import type { FrameReply, FrameRequest } from "./frameWorker";

export interface FrameReader {
  /** Текущий кадр видео: координаты и картинки. Видео при этом продолжает играть */
  read: (
    video: HTMLVideoElement,
    options: Pick<FrameRequest, "trim" | "crop" | "image">
  ) => Promise<FrameReply>;
  dispose: () => void;
}

/** Сразу после смены ролика кадр ещё не готов, хотя видео уже «загружено» — ждём его */
async function grab(video: HTMLVideoElement): Promise<ImageBitmap> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await createImageBitmap(video);
    } catch (err) {
      if (attempt >= 20) throw err;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
}

export function createFrameReader(): FrameReader {
  const worker = new Worker(new URL("./frameWorker.ts", import.meta.url));
  const waiting = new Map<number, (reply: FrameReply) => void>();
  let next = 0;
  worker.onmessage = (e: MessageEvent<FrameReply>) => {
    waiting.get(e.data.id)?.(e.data);
    waiting.delete(e.data.id);
  };
  return {
    async read(video, options) {
      const bitmap = await grab(video);
      const id = ++next;
      const reply = await new Promise<FrameReply>((resolve) => {
        waiting.set(id, resolve);
        worker.postMessage({ id, bitmap, ...options } satisfies FrameRequest, [bitmap]);
      });
      if (reply.error) throw new Error(reply.error);
      return reply;
    },
    dispose: () => worker.terminate(),
  };
}
