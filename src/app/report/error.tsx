"use client";

export default function ReportError({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-white p-6 text-ink">
      <div className="max-w-md">
        <h1 className="text-2xl font-bold">Отчёт не открылся</h1>
        <p className="mt-2 text-lg leading-snug">База данных не отвечает.</p>
        <button type="button" onClick={reset} className="mt-4 min-h-[48px] rounded-md bg-sign px-5 font-bold text-white">
          Попробовать снова
        </button>
      </div>
    </main>
  );
}
