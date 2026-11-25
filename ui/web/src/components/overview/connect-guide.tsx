import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { buttonVariants } from "@/components/ui/button";
import { Panel } from "@/components/ui/panel";
import { Token } from "@/components/ui/token";
import { cn } from "@/lib/utils";

const STEPS: { title: string; body: ReactNode; to: string; action: string }[] = [
  {
    title: "Name a client and create its key",
    body: "Each tool or script gets its own name, so you can see what it sent.",
    to: "/clients",
    action: "Create a key",
  },
  {
    title: "Point the tool at HysHys",
    body: (
      <>
        Change the tool's base URL to <Token>http://localhost:8787/v1</Token> and use the new key instead of the
        provider's.
      </>
    ),
    to: "/connect",
    action: "Show the steps",
  },
  {
    title: "Send a prompt",
    body: "Use the tool as usual. Requests show up here within seconds, with the values that were hushed.",
    to: "/playground",
    action: "Try a prompt first",
  },
];

// Shown in place of the flow while the window has no events: the three steps to the first request.
export function ConnectGuide() {
  return (
    <Panel
      title="No requests yet"
      subtitle="Connect a tool and its requests appear here. Three steps."
    >
      <ol className="grid gap-4 md:grid-cols-3">
        {STEPS.map((step, i) => (
          <li key={step.title} className="flex flex-col gap-2 rounded-lg border border-line bg-glass p-4">
            <span
              aria-hidden="true"
              className="grid size-7 place-items-center rounded-full bg-hush/15 text-sm font-semibold text-hush"
            >
              {i + 1}
            </span>
            <b className="font-medium">{step.title}</b>
            <p className="flex-1 text-[13px] text-text-2">{step.body}</p>
            <Link to={step.to} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "self-start")}>
              {step.action}
            </Link>
          </li>
        ))}
      </ol>
    </Panel>
  );
}
