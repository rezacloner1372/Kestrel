import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { APP_NAME, AppTitle } from "./AppTitle";

describe("AppTitle", () => {
  it("renders the product name as the page heading", () => {
    render(<AppTitle />);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(APP_NAME);
  });

  it("shows the Phase 1 label", () => {
    render(<AppTitle />);
    expect(screen.getByTestId("phase")).toHaveTextContent("فاز ۱");
  });
});
