import { useWindow, WINDOWS } from "@/lib/use-window";
import { cn } from "@/lib/utils";

// The 1 h / 24 h / 7 d / 30 d switch. It writes ?w= (see useWindow). Shown in the header of pages that read the window.
export function WindowSwitch() {
  const [current, setWindow] = useWindow();
  return (
    <div role="group" aria-label="Time window" className="inline-flex rounded-[10px] border border-line bg-black/20 p-[3px]">
      {WINDOWS.map((w) => (
        <button
          key={w.value}
          type="button"
          aria-pressed={current === w.value}
          onClick={() => setWindow(w.value)}
          className={cn(
            "rounded-[7px] px-2.5 py-1 text-[13px] text-text-2 hover:text-foreground",
            current === w.value && "bg-hush/20 text-foreground",
          )}
        >
          {w.label}
        </button>
      ))}
    </div>
  );
}
