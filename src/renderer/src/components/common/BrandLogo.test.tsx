import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import BrandLogo from "./BrandLogo";

describe("BrandLogo", () => {
  // @lat: [[provider-setup#Provider setup#HIPS provider preset#Key card logo]]
  it.each(["hips", "HIPS_API_KEY"])("shows the HIPS logo for %s", (value) => {
    render(<BrandLogo provider={value} />);

    expect(screen.getByRole("img")).toHaveAttribute("alt", "hips");
  });
});
