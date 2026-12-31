import { describe, expect, it, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { DocumentTitle } from "../document-title";

describe("DocumentTitle", () => {
  beforeEach(() => {
    document.title = "Acadivo";
  });

  it("names the tab after the page", () => {
    render(<DocumentTitle title="Fees" />);
    expect(document.title).toBe("Fees · Acadivo");
  });

  it("puts the page's name back when something else rewrites the title afterwards", async () => {
    render(<DocumentTitle title="Fees" />);
    // What the framework does after a move between pages: its own <title> again.
    document.title = "Acadivo";
    await waitFor(() => expect(document.title).toBe("Fees · Acadivo"));
  });

  it("follows the newest page and falls back when it leaves", () => {
    const first = render(<DocumentTitle title="Fees" />);
    const second = render(<DocumentTitle title="Collect a fee" />);
    expect(document.title).toBe("Collect a fee · Acadivo");
    second.unmount();
    expect(document.title).toBe("Fees · Acadivo");
    first.unmount();
    expect(document.title).toBe("Acadivo");
  });

  it("moves from one page's name to the next without going through the bare app name", () => {
    const { rerender } = render(<DocumentTitle title="Fees" />);
    rerender(<DocumentTitle title="Results" />);
    expect(document.title).toBe("Results · Acadivo");
  });
});
