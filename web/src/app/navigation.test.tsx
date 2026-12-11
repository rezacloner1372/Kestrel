import { fireEvent, render, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Navigation } from "./navigation";

afterEach(()=>vi.unstubAllGlobals());

test("sidebar exposes only supplied sections in named groups and navigates to the selected section",()=>{
  vi.stubGlobal("matchMedia",()=>({matches:true,addEventListener:vi.fn(),removeEventListener:vi.fn()}));
  vi.stubGlobal("scrollTo",vi.fn());
  const choose=vi.fn();
  const {container}=render(<Navigation items={[{id:"summary",title:"داشبورد"},{id:"reports",title:"گزارش‌ها"}]}
    tab="summary" choose={choose} username="viewer" logout={()=>{}} search={()=>{}} role="viewer"/>);
  const sidebar=within(container.querySelector("aside")!);
  expect(sidebar.getByRole("button",{name:"نمای کلی"})).toHaveAttribute("aria-current","page");
  expect(sidebar.getByText("داشبورد")).toBeTruthy();
  expect(sidebar.queryByRole("button",{name:"کاربران"})).toBeNull();
  expect(sidebar.queryByText("فروش")).toBeNull();
  const dialog=container.querySelector("dialog")!;
  dialog.close=vi.fn();
  fireEvent.click(sidebar.getByRole("button",{name:"گزارش‌ها"}));
  expect(choose).toHaveBeenCalledWith("reports");
});
