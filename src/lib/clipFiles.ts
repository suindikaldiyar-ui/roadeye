// Видео из выгрузок video.citypoint.ru. Платформа отдаёт ZIP с расширением .rar,
// внутри — ролик .mp4 и PDF-отчёт. Распаковываем в браузере, чтобы не делать это руками.

const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_OF_DIRECTORY = 0x06054b50;

const isVideoName = (name: string) => /\.(mp4|m4v|mov|webm)$/i.test(name);

async function unzipVideos(file: File): Promise<File[]> {
  const view = new DataView(await file.arrayBuffer());
  // запись о конце каталога — в последних 64 КБ
  let end = view.byteLength - 22;
  const limit = Math.max(0, end - 0xffff);
  while (end >= limit && view.getUint32(end, true) !== END_OF_DIRECTORY) end--;
  if (end < limit) throw new Error("архив повреждён");

  const videos: File[] = [];
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  for (let i = 0; i < count && view.getUint32(p, true) === CENTRAL_HEADER; i++) {
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLength = view.getUint16(p + 28, true);
    const local = view.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(view.buffer, p + 46, nameLength));
    p += 46 + nameLength + view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    if (!isVideoName(name)) continue;

    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const packed = new Blob([new Uint8Array(view.buffer, start, size)]);
    let blob: Blob;
    if (method === 0) blob = packed;
    else if (method === 8) {
      blob = await new Response(
        packed.stream().pipeThrough(new DecompressionStream("deflate-raw"))
      ).blob();
    } else throw new Error("неизвестный способ сжатия");
    videos.push(new File([blob], name.split("/").pop() ?? name, { type: "video/mp4" }));
  }
  return videos;
}

/** Ролики из выбранных файлов: видео как есть, архивы платформы распаковываются */
export async function collectClips(files: File[]): Promise<{ clips: File[]; problems: string[] }> {
  const clips: File[] = [];
  const problems: string[] = [];
  for (const file of files) {
    if (isVideoName(file.name)) {
      clips.push(file);
      continue;
    }
    try {
      const head = new DataView(await file.slice(0, 4).arrayBuffer());
      if (head.byteLength < 4 || head.getUint32(0, true) !== LOCAL_HEADER) {
        problems.push(`${file.name}: это не видео и не архив CityPoint`);
        continue;
      }
      const found = await unzipVideos(file);
      if (found.length) clips.push(...found);
      else problems.push(`${file.name}: в архиве нет видео`);
    } catch (err) {
      problems.push(`${file.name}: ${err instanceof Error ? err.message : "не удалось открыть"}`);
    }
  }
  return { clips, problems };
}
