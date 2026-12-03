'use strict';
/* Exercises the production client with a local fake transport. Never requests a real URL. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { upscale, API, PRECISION } = require('./client');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');
const TASK = '046b6c7f-0b8a-43b9-b35d-6489e6daee91';
async function selfTest() {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'mockup-magnific-'));
  try {
    const input = path.join(temp, 'input.png'); fs.writeFileSync(input, PNG);
    for (const mode of ['upscale', 'restore']) {
      let calls = 0;
      const api = mode === 'restore' ? PRECISION : API;
      const request = async info => {
      calls++;
      if (calls === 1) {
        assert.equal(info.url, api); assert.equal(info.method, 'POST');
        const body = JSON.parse(info.body.toString());
        assert.equal(body.image, PNG.toString('base64'));
        if (mode === 'restore') assert.equal(body.sharpen, 50);
        else assert.equal(body.scale_factor, '2x');
        return { status: 200, body: Buffer.from(JSON.stringify({ data: { task_id: TASK, status: 'IN_PROGRESS' } })) };
      }
      if (calls === 2) {
        assert.equal(info.url, api + '/' + TASK);
        return { status: 200, body: Buffer.from(JSON.stringify({ data: { task_id: TASK, status: 'COMPLETED', generated: ['https://ai-statics.freepik.com/test.jpg'] } })) };
      }
      assert.equal(info.url, 'https://ai-statics.freepik.com/test.jpg');
      return { status: 200, body: PNG };
      };
      const result = await upscale({ input, output: path.join(temp, 'out'), mode, key: 'offline-check', request, wait: async () => {}, maxPolls: 2 });
      assert.equal(calls, 3); assert(fs.readFileSync(result.path).equals(PNG));
    }
    return true;
  } finally { fs.rmSync(temp, { recursive: true, force: true }); }
}
module.exports = { selfTest, PNG, TASK };
