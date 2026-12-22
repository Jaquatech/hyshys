import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DpoReportButton } from "@/components/overview/dpo-report-button";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("DpoReportButton", () => {
  it("opens the format menu and downloads the selected DPO report", async () => {
    const fetchMock = vi.fn(async (_input: string | URL | Request) => new Response("# HysHys DPO Report\n", { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const createObjectURL = vi.fn(() => "blob:dpo");
    const revokeObjectURL = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL, revokeObjectURL }));
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    render(<DpoReportButton hours={24} />);

    fireEvent.click(screen.getByRole("button", { name: "DPO report" }));
    fireEvent.click(screen.getByRole("menuitem", { name: /Markdown \(\.md\)/ }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("/api/reports/dpo?");
    expect(url).toContain("format=md");
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:dpo");
  });
});
