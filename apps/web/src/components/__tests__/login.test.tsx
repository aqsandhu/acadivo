import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { I18nProvider } from "@/lib/i18n/I18nProvider";
import { ApiError } from "@/lib/api/client";

const replace = vi.fn();
const login = vi.fn();
const verifyTwoFactor = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace, push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => "/login",
}));
vi.mock("@/lib/auth/AuthProvider", () => ({
  useAuth: () => ({ login, verifyTwoFactor, status: "anonymous", user: null }),
}));

import { LoginForm } from "@/app/login/LoginForm";

const renderForm = () =>
  render(
    <I18nProvider initialLocale="en">
      <LoginForm />
    </I18nProvider>
  );

describe("LoginForm", () => {
  beforeEach(() => {
    replace.mockReset();
    login.mockReset();
    verifyTwoFactor.mockReset();
  });

  const fill = (id: string, pw: string) => {
    fireEvent.change(screen.getByLabelText(/ID/i, { selector: "input" }), { target: { value: id } });
    fireEvent.change(screen.getByLabelText(/password/i, { selector: "input" }), { target: { value: pw } });
    fireEvent.submit(screen.getByRole("button", { name: /log in/i }).closest("form")!);
  };

  it("signs in and goes to the role's home", async () => {
    login.mockResolvedValue({ kind: "ok", user: { role: "TEACHER" } });
    renderForm();
    fill("t-sch1-0001", "secret123");
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/teacher"));
    expect(login).toHaveBeenCalledWith("t-sch1-0001", "secret123");
  });

  it("asks for the 2FA code when the account needs it", async () => {
    login.mockResolvedValue({ kind: "2fa", twoFactorToken: "tmp" });
    verifyTwoFactor.mockResolvedValue({ role: "PRINCIPAL" });
    renderForm();
    fill("P-SCH1-0001", "secret123");
    const code = await screen.findByLabelText(/code/i, { selector: "input" });
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.submit(code.closest("form")!);
    await waitFor(() => expect(verifyTwoFactor).toHaveBeenCalledWith("tmp", "123456"));
    expect(replace).toHaveBeenCalledWith("/principal");
  });

  it("at the code step a wrong code is called a wrong code, not a wrong password", async () => {
    login.mockResolvedValue({ kind: "2fa", twoFactorToken: "tmp" });
    verifyTwoFactor.mockRejectedValue(new ApiError("Invalid authentication code", 401, "2FA_INVALID_CODE"));
    renderForm();
    fill("P-SCH1-0001", "secret123");
    const code = await screen.findByLabelText(/code/i, { selector: "input" });
    fireEvent.change(code, { target: { value: "000000" } });
    fireEvent.submit(code.closest("form")!);
    expect(await screen.findByText(/That code is not correct/i)).toBeInTheDocument();
    expect(screen.queryByText(/ID or password/i)).toBeNull();
    // Still at the code step, with an empty box for the next try.
    expect(screen.getByLabelText(/code/i, { selector: "input" })).toHaveValue("");
  });

  it("goes back to the first step when the code step has expired", async () => {
    login.mockResolvedValue({ kind: "2fa", twoFactorToken: "tmp" });
    verifyTwoFactor.mockRejectedValue(new ApiError("Two-factor session expired. Please log in again.", 401, "INVALID_2FA_TOKEN"));
    renderForm();
    fill("P-SCH1-0001", "secret123");
    const code = await screen.findByLabelText(/code/i, { selector: "input" });
    fireEvent.change(code, { target: { value: "123456" } });
    fireEvent.submit(code.closest("form")!);
    expect(await screen.findByText(/waited too long/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /log in/i })).toBeInTheDocument();
  });

  it("explains wrong credentials", async () => {
    login.mockRejectedValue(new ApiError("Invalid credentials", 401));
    renderForm();
    fill("S-SCH1-0001", "wrong-pass1");
    expect(await screen.findByText("The ID or password is not correct.")).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("keeps the button enabled and points at the empty box instead of greying out", async () => {
    renderForm();
    const button = screen.getByRole("button", { name: /log in/i });
    expect(button).toBeEnabled();
    fireEvent.submit(button.closest("form")!);
    expect(await screen.findByText("Type your ID first.")).toBeInTheDocument();
    expect(screen.getByLabelText(/ID/i, { selector: "input" })).toHaveFocus();
    fireEvent.change(screen.getByLabelText(/ID/i, { selector: "input" }), { target: { value: "T-1" } });
    fireEvent.submit(button.closest("form")!);
    expect(await screen.findByText("Type your password.")).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
  });

  it("shows the first-time path as its own card", () => {
    renderForm();
    const card = screen.getByTestId("first-time-card");
    expect(card).toHaveAttribute("href", "/set-password");
    expect(card).toHaveTextContent("First time here?");
  });
});
