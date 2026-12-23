/** Размер кадра из заголовка MP4 (описание видеодорожки stsd); null — не разобрали */
export function mp4FrameSize(file: Buffer): { width: number; height: number } | null {
  const codecs = ["avc1", "avc3", "hvc1", "hev1"];
  for (let i = file.indexOf("stsd"); i >= 0; i = file.indexOf("stsd", i + 4)) {
    // stsd: версия и флаги (4), число записей (4), размер записи (4), кодек (4)
    if (!codecs.includes(file.toString("latin1", i + 16, i + 20)) || i + 48 > file.length) continue;
    return { width: file.readUInt16BE(i + 44), height: file.readUInt16BE(i + 46) };
  }
  return null;
}
