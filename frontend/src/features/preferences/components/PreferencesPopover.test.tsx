import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { App as AntApp } from "antd";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getStartupSettings, setStartupEnabled } from "../startup";
import { PreferencesPopover } from "./PreferencesPopover";

vi.mock("../startup", () => ({
  getStartupSettings: vi.fn(),
  setStartupEnabled: vi.fn(),
}));

const getStartupSettingsMock = vi.mocked(getStartupSettings);
const setStartupEnabledMock = vi.mocked(setStartupEnabled);

beforeEach(() => {
  getStartupSettingsMock.mockResolvedValue({ supported: true, enabled: false });
  setStartupEnabledMock.mockImplementation(async (enabled) => ({
    supported: true,
    enabled,
  }));
});

describe("preferences login startup control", () => {
  it("loads and updates the current-user startup setting", async () => {
    const user = userEvent.setup();
    render(
      <AntApp>
        <PreferencesPopover />
      </AntApp>,
    );

    await user.click(screen.getByRole("button", { name: "打开偏好设置" }));
    const startupControl = await screen.findByRole("radiogroup", {
      name: "开机自启",
    });
    const startupEnabledOption = screen.getByRole("radio", { name: "开启" });
    const startupDisabledOption = screen.getByRole("radio", { name: "关闭" });
    expect(startupControl).toHaveAttribute("aria-label", "开机自启");
    expect(startupEnabledOption).toBeEnabled();
    fireEvent.click(startupEnabledOption);
    await waitFor(() =>
      expect(setStartupEnabledMock).toHaveBeenCalledWith(true),
    );

    fireEvent.click(startupDisabledOption);
    await waitFor(() =>
      expect(setStartupEnabledMock).toHaveBeenCalledWith(false),
    );
    expect(getStartupSettingsMock).toHaveBeenCalledOnce();
  });

  it("keeps the control disabled when the current runtime is unsupported", async () => {
    getStartupSettingsMock.mockResolvedValue({
      supported: false,
      enabled: false,
    });
    const user = userEvent.setup();
    render(
      <AntApp>
        <PreferencesPopover />
      </AntApp>,
    );

    await user.click(screen.getByRole("button", { name: "打开偏好设置" }));
    expect(screen.getByRole("radio", { name: "开启" })).toBeDisabled();
  });
});
