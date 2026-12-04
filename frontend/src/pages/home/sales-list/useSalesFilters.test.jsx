import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSalesFilters } from "./useSalesFilters";

function setup() {
  const setPageIndex = vi.fn();
  const hook = renderHook(() => useSalesFilters({ setPageIndex }));
  return { setPageIndex, ...hook };
}

describe("useSalesFilters", () => {
  it("applies a filter value and resets pagination", () => {
    const { result, setPageIndex } = setup();

    act(() => result.current.applyFilterValue("client", "Acme"));

    expect(result.current.filters).toEqual({ client: "Acme", status: "", folio: "" });
    expect(result.current.activeFilterCount).toBe(1);
    expect(setPageIndex).toHaveBeenCalledWith(0);
  });

  it("opens and closes the facet picker with a clean search", () => {
    const { result } = setup();

    act(() => result.current.setFilterPickerSearch("old"));
    act(() => result.current.openFilterPicker("status"));

    expect(result.current.activeFilterPickerField).toBe("status");
    expect(result.current.activeFilterPickerConfig).toMatchObject({ optionsKey: "statuses" });
    expect(result.current.filterPickerSearch).toBe("");
    expect(result.current.filterPickerPage).toBe(0);

    act(() => result.current.closeFilterPicker());
    expect(result.current.activeFilterPickerConfig).toBeNull();
  });

  it("closing the filter panel also resets the picker", () => {
    const { result } = setup();

    act(() => result.current.toggleFilters());
    expect(result.current.showFilters).toBe(true);
    act(() => result.current.openFilterPicker("folio"));
    act(() => result.current.setFilterPickerSearch("VTA"));
    act(() => result.current.toggleFilters());

    expect(result.current.showFilters).toBe(false);
    expect(result.current.activeFilterPickerField).toBeNull();
    expect(result.current.filterPickerSearch).toBe("");
  });

  it("clears every filter, the picker and pagination", () => {
    const { result, setPageIndex } = setup();

    act(() => result.current.applyFilterValue("client", "Acme"));
    act(() => result.current.applyFilterValue("status", "ACEPTADA"));
    act(() => result.current.openFilterPicker("client"));
    setPageIndex.mockClear();
    act(() => result.current.clearFilters());

    expect(result.current.filters).toEqual({ client: "", status: "", folio: "" });
    expect(result.current.activeFilterCount).toBe(0);
    expect(result.current.activeFilterPickerField).toBeNull();
    expect(setPageIndex).toHaveBeenCalledWith(0);
  });
});
