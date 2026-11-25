import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

// Guards unsaved edits against leaving the page. While `active`:
//  - closing or reloading the tab asks the browser's own question (beforeunload);
//  - a click on an in-app link is held back and `pendingHref` names where it was going. The page shows its
//    "Discard unsaved changes?" dialog, then calls `leave()` (go there) or `stay()` (drop the click).
// The app uses BrowserRouter, which has no navigation blocker, so links are caught on the way in.
export function useLeaveGuard(active: boolean) {
  const navigate = useNavigate();
  const [pendingHref, setPendingHref] = useState<string | null>(null);

  useEffect(() => {
    if (!active) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!link || (link.getAttribute("target") ?? "_self") !== "_self") return;
      const href = link.getAttribute("href") ?? "";
      if (!href.startsWith("/") || href.startsWith("//")) return;
      event.preventDefault();
      event.stopPropagation();
      setPendingHref(href);
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    document.addEventListener("click", onClick, true);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      document.removeEventListener("click", onClick, true);
    };
  }, [active]);

  const stay = useCallback(() => setPendingHref(null), []);
  const leave = useCallback(() => {
    const href = pendingHref;
    setPendingHref(null);
    if (href !== null) navigate(href);
  }, [navigate, pendingHref]);

  return { pendingHref, stay, leave };
}
