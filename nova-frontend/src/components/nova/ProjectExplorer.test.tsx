import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ProjectExplorer, type TreeNode } from "@/components/nova/ProjectExplorer";

const nodes: TreeNode[] = [
  {
    name: "src",
    path: "src",
    kind: "dir",
    bytes: 0,
    children: [{ name: "Widget.tsx", path: "src/Widget.tsx", kind: "file", bytes: 20, children: [] }],
  },
];

describe("project explorer", () => {
  it("shows the tree and toggles a file into the agent context", () => {
    const onOpen = vi.fn();
    const onToggle = vi.fn();
    render(<ProjectExplorer nodes={nodes} activePath="" context={[]} changes={{ "src/Widget.tsx": "M" }} onOpen={onOpen} onToggle={onToggle} />);
    expect(screen.getByRole("button", { name: /src/ })).toBeTruthy();
    expect(screen.queryByText(/Widget\.tsx/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /src/ }));
    fireEvent.click(screen.getByText(/Widget\.tsx/));
    expect(onOpen).toHaveBeenCalledWith("src/Widget.tsx");
    fireEvent.click(screen.getByTestId("code-context-src/Widget.tsx"));
    expect(onToggle).toHaveBeenCalledWith("src/Widget.tsx", true);
    expect(screen.getByTestId("code-git-mark-src/Widget.tsx").textContent).toBe("M");
  });
});
