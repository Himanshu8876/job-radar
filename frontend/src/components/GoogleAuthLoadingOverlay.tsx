interface GoogleAuthLoadingOverlayProps {
  text: string;
}

export default function GoogleAuthLoadingOverlay({
  text,
}: GoogleAuthLoadingOverlayProps) {
  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-gray-950/45 px-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={text}
    >
      <div className="flex min-w-64 flex-col items-center rounded-2xl border border-white/20 bg-white px-8 py-7 text-center shadow-2xl">
        <div
          className="h-10 w-10 animate-spin rounded-full border-4 border-gray-200 border-t-black"
          aria-hidden="true"
        />
        <p className="mt-4 text-base font-medium text-gray-900" role="status">
          {text}
        </p>
      </div>
    </div>
  );
}
