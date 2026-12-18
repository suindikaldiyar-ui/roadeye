import assert from "node:assert/strict";
import { test } from "node:test";
import { findJpegEnd, jpegSplitter } from "../lib/ffmpeg.js";

const u16 = (n) => Buffer.from([n >> 8, n & 0xff]);

/** Минимальный «JPEG» со всеми ловушками: FFD9 внутри сегмента, byte stuffing, RST, байт-заполнитель */
function fakeJpeg(id) {
  const app0Payload = Buffer.from([0x4a, 0x46, 0x49, 0x46, 0x00, 0xff, 0xd9, id]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    Buffer.from([0xff, 0xe0]),
    u16(app0Payload.length + 2),
    app0Payload,
    Buffer.from([0xff, 0xda]),
    u16(8),
    Buffer.from([1, 1, 0, 0, 63, 0]),
    Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, id, 0xff, 0xff, 0xd9]),
  ]);
}

test("findJpegEnd: целый кадр и недочитанный", () => {
  const jpeg = fakeJpeg(1);
  assert.equal(findJpegEnd(jpeg, 0), jpeg.length);
  assert.equal(findJpegEnd(jpeg.subarray(0, jpeg.length - 1), 0), -1);
  assert.equal(findJpegEnd(jpeg.subarray(0, 12), 0), -1);
});

test("jpegSplitter: кадры из потока, порезанного на куски любой длины", () => {
  const a = fakeJpeg(1);
  const b = fakeJpeg(2);
  const stream = Buffer.concat([Buffer.from([0x00, 0xff, 0x13]), a, b, Buffer.from([0xff])]);
  for (let size = 1; size <= 9; size++) {
    const frames = [];
    const feed = jpegSplitter((f) => frames.push(f));
    for (let i = 0; i < stream.length; i += size) feed(stream.subarray(i, i + size));
    assert.deepEqual(frames, [a, b], `размер куска ${size}`);
  }
});
