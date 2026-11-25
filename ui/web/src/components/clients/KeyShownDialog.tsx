import { CopyButton } from "@/components/debug/copy-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { CreatedKey } from "@/lib/api-client-keys";

interface KeyShownDialogProps {
  // The key just created. Null closes the dialog; the key is then gone from the page.
  created: CreatedKey | null;
  onClose: () => void;
}

// Shows the full key once, with a copy button and an example header. Closing it drops the key: the page keeps it
// only in state, never in the URL, storage or the console.
export function KeyShownDialog({ created, onClose }: KeyShownDialogProps) {
  return (
    <Dialog
      open={created !== null}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {created !== null && (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New key for {created.client}</DialogTitle>
            <DialogDescription>
              This is the only time the full key is shown. Copy it now and give it to the client. HysHys keeps only
              a hash, so a lost key cannot be shown again; create a new one instead.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-2">
            <p className="text-sm font-medium">Key</p>
            <code
              aria-label="New API key"
              className="block break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-sm"
            >
              {created.key}
            </code>
            <div>
              <CopyButton text={created.key} label="Copy key" />
            </div>
          </div>
          <div className="grid gap-2">
            <p className="text-sm font-medium">Use it as a Bearer token</p>
            <code className="block break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-muted-foreground">
              {`Authorization: Bearer ${created.key}`}
            </code>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
