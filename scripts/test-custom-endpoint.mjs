import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reelgraph-custom-'));
process.env.DATA_DIR = tempDir;
process.env.JWT_SECRET = 'custom-endpoint-provider-test-secret';

const calls = [];
const server = http.createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  calls.push({ url: req.url, body, auth: req.headers.authorization || null });
  res.setHeader('Content-Type', 'application/json');
  if (req.url === '/v1/models') {
    return res.end(JSON.stringify({ data: [
      { id: 'llama3.2', name: 'Llama 3.2' },
      { id: 'flux-1.1-pro', name: 'FLUX 1.1 Pro' },
    ] }));
  }
  if (req.url === '/v1/chat/completions') {
    return res.end(JSON.stringify({
      model: body.model,
      usage: { total_tokens: 7 },
      choices: [{ message: { content: 'mock custom prompt' } }],
    }));
  }
  if (req.url === '/v1/images/generations') {
    assert.equal(body.model, 'flux-1.1-pro');
    assert.equal(body.response_format, 'b64_json');
    assert.equal(body.size, '9:16');
    return res.end(JSON.stringify({ model: body.model, data: [{ b64_json: PNG }] }));
  }
  if (req.url === '/v1/images/edits') {
    assert.equal(body.model, 'flux-1.1-pro');
    assert.equal(body.response_format, 'b64_json');
    assert.match(body.images[0], /^data:image\/png;base64,/);
    return res.end(JSON.stringify({ model: body.model, data: [{ b64_json: PNG }] }));
  }
  res.statusCode = 404;
  res.end(JSON.stringify({ error: 'not found' }));
});

// 严格 schema 的端点：只接受 {model, prompt}，错误通过 200 + {code,message} 返回
const strictCalls = [];
const strictServer = http.createServer(async (req, res) => {
  if (req.url === '/flux.png') {
    res.setHeader('Content-Type', 'image/png');
    return res.end(Buffer.from(PNG, 'base64'));
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  strictCalls.push(body);
  res.setHeader('Content-Type', 'application/json');
  if (body.model === 'broken-model') {
    res.statusCode = 400;
    return res.end(JSON.stringify({ code: 40001, message: 'model not found' }));
  }
  if (body.model === 'empty-model') {
    return res.end(JSON.stringify({}));
  }
  const extraKeys = Object.keys(body).filter((k) => k !== 'model' && k !== 'prompt');
  if (extraKeys.length) {
    return res.end(JSON.stringify({ code: 20012, message: `unknown parameter: ${extraKeys.join(',')}` }));
  }
  // 图片以字符串数组返回，验证深层解析
  res.end(JSON.stringify({ images: [`http://127.0.0.1:${strictServer.address().port}/flux.png`] }));
});

// 魔搭 ModelScope 异步协议：POST 返回 task_id，GET /v1/tasks/{id} 轮询
const msCalls = [];
const msServer = http.createServer(async (req, res) => {
  if (req.url === '/out.png') {
    res.setHeader('Content-Type', 'image/png');
    return res.end(Buffer.from(PNG, 'base64'));
  }
  if (req.method === 'GET' && req.url.startsWith('/v1/tasks/')) {
    msCalls.push({ url: req.url, headers: req.headers });
    assert.equal(req.headers['x-modelscope-task-type'], 'image_generation');
    res.setHeader('Content-Type', 'application/json');
    if (req.url === '/v1/tasks/task_fail') {
      return res.end(JSON.stringify({ task_status: 'FAILED', message: 'boom' }));
    }
    return res.end(JSON.stringify({
      task_status: 'SUCCEED',
      output_images: [`http://127.0.0.1:${msServer.address().port}/out.png`],
    }));
  }
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  msCalls.push({ url: req.url, headers: req.headers, body });
  assert.equal(req.headers['x-modelscope-async-mode'], 'true');
  res.setHeader('Content-Type', 'application/json');
  const id = body.model === 'ms-fail' ? 'task_fail' : 'task_ok';
  res.end(JSON.stringify({ task_id: id }));
});

await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
await new Promise((resolve) => strictServer.listen(0, '127.0.0.1', resolve));
await new Promise((resolve) => msServer.listen(0, '127.0.0.1', resolve));
try {
  const { setSetting, setSecretSetting } = await import('../server/src/db.js');
  const custom = await import('../server/src/custom.js');
  const address = server.address();
  setSetting('customEnabled', '1');
  setSetting('customName', '测试端点');
  setSetting('customBaseUrl', `http://127.0.0.1:${address.port}/v1`);
  setSetting('customTextModel', 'llama3.2');
  setSetting('customImageModel', 'flux-1.1-pro');

  // 显示名与基础地址归一化
  assert.equal(custom.displayName(), '测试端点');
  assert.equal(custom.isEnabled(), true);
  assert.equal(
    custom.normalizeBaseUrl(`http://127.0.0.1:${address.port}/v1/`),
    `http://127.0.0.1:${address.port}`,
  );

  // 未配置 Key 时也应可用，且不发送 Authorization
  const models = await custom.listModels({ force: true });
  assert.equal(models.text[0].id, 'llama3.2');
  assert.equal(models.image[0].id, 'flux-1.1-pro');
  assert.equal(calls.at(-1).auth, null);

  const text = await custom.generateText({ messages: [{ role: 'user', content: 'test' }] });
  assert.equal(text.content, 'mock custom prompt');
  assert.equal(calls.at(-1).auth, null);

  const image = await custom.generateImage({
    prompt: 'portrait', size: '9:16', resolution: '2K', jobId: 'plain',
  });
  assert.ok(fs.existsSync(path.join(tempDir, 'media', image.fileName)));

  const edited = await custom.generateImage({
    prompt: 'keep the same face',
    images: [`data:image/png;base64,${PNG}`],
    jobId: 'reference',
  });
  assert.ok(fs.existsSync(path.join(tempDir, 'media', edited.fileName)));
  assert.deepEqual(
    calls.filter((item) => item.url.startsWith('/v1/images/')).map((item) => item.url),
    ['/v1/images/generations', '/v1/images/edits'],
  );

  // 配置 Key 后应携带 Bearer
  setSecretSetting('customApiKey', 'sk-custom-test');
  await custom.listModels({ force: true });
  assert.equal(calls.at(-1).auth, 'Bearer sk-custom-test');

  // 严格 schema 端点：首个 payload 被 400 拒绝后，按最小 payload 重试成功
  setSetting('customBaseUrl', `http://127.0.0.1:${strictServer.address().port}/v1`);
  const strictImage = await custom.generateImage({ prompt: 'strict endpoint', size: '9:16', jobId: 'strict' });
  assert.ok(fs.existsSync(path.join(tempDir, 'media', strictImage.fileName)));
  assert.equal(strictCalls.length, 3);
  assert.deepEqual(Object.keys(strictCalls.at(-1)).sort(), ['model', 'prompt']);

  // 非标准错误体（{code,message}）也要把上游信息透出来
  await assert.rejects(
    () => custom.generateImage({ prompt: 'broken', model: 'broken-model', jobId: 'broken' }),
    (err) => /model not found/.test(err.message) && /400/.test(err.message),
  );

  // 2xx + 空响应：把上游原文带进错误
  await assert.rejects(
    () => custom.generateImage({ prompt: 'empty', model: 'empty-model', jobId: 'empty' }),
    (err) => /响应中没有图片字段/.test(err.message),
  );

  // 魔搭 ModelScope 异步协议：提交任务 → 轮询 /v1/tasks/{id} → 取 output_images
  setSetting('customBaseUrl', `http://127.0.0.1:${msServer.address().port}/v1`);
  const msImage = await custom.generateImage({ prompt: 'modelscope', model: 'ms-model', size: '9:16', jobId: 'ms' });
  assert.ok(fs.existsSync(path.join(tempDir, 'media', msImage.fileName)));
  assert.equal(msCalls.filter((item) => item.url === '/v1/images/generations').length, 1);
  assert.equal(msCalls.filter((item) => item.url === '/v1/tasks/task_ok').length, 1);

  // 任务失败要带出上游原因
  await assert.rejects(
    () => custom.generateImage({ prompt: 'fail', model: 'ms-fail', jobId: 'ms-fail' }),
    (err) => /图片任务失败/.test(err.message) && /boom/.test(err.message),
  );

  // 停用后 isEnabled 为 false
  setSetting('customEnabled', '0');
  assert.equal(custom.isEnabled(), false);

  console.log('Custom endpoint provider mock test passed');
} finally {
  await new Promise((resolve) => server.close(resolve));
  await new Promise((resolve) => strictServer.close(resolve));
  await new Promise((resolve) => msServer.close(resolve));
  fs.rmSync(tempDir, { recursive: true, force: true });
}
