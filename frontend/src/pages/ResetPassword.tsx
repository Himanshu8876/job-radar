import { useState } from "react";
import type { FormEvent, MouseEvent } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff, X } from "lucide-react";
import axios from "axios";
import api from "../api/client";
import PasswordRequirements from "../components/PasswordRequirements";
import { meetsPasswordPolicy } from "../utils/passwordPolicy";

interface ResetPasswordProps {
  token?: string;
  onClose?: () => void;
  onSuccess?: () => void;
}

function ResetPassword({
  token: verifiedToken,
  onClose,
  onSuccess,
}: ResetPasswordProps = {}) {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const token = verifiedToken || searchParams.get("token") || "";
  const isModal = Boolean(onSuccess);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [succeeded, setSucceeded] = useState(false);

  const formIsValid = meetsPasswordPolicy(password)
    && password === confirmPassword;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    if (!token || !formIsValid) return;

    try {
      setLoading(true);
      await api.post("/auth/reset-password", {
        token,
        password,
        confirmPassword,
      });
      if (onSuccess) {
        onSuccess();
      } else {
        setSucceeded(true);
        navigate("/reset-password", { replace: true });
      }
    } catch (requestError: unknown) {
      setError(
        (axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message
          : undefined)
          || "Unable to reset your password. Please try again."
      );
    } finally {
      setLoading(false);
    }
  }

  const content = succeeded ? (
    <>
      <h1 className="text-3xl font-bold">Password updated</h1>
      <p role="status" className="mt-3 text-gray-600">
        Your password was reset successfully. You can now sign in.
      </p>
      <Link
        to="/login"
        className="mt-6 block w-full rounded-lg bg-black py-3 text-center font-medium text-white hover:bg-gray-800"
      >
        Return to login
      </Link>
    </>
  ) : !token ? (
    <>
      <h1 className="text-3xl font-bold">Reset link unavailable</h1>
      <p className="mt-3 text-gray-600">
        This link is missing or has already been used. Request a new one from the login page.
      </p>
      <Link to="/login" className="mt-5 inline-block font-medium underline">
        Return to login
      </Link>
    </>
  ) : (
    <>
      <header className="mb-8">
        <h1 className="text-3xl font-bold">Choose a new password</h1>
        <p className="mt-2 text-gray-600">
          Use a strong password you have not used before.
        </p>
      </header>

      {error && (
        <p role="alert" className="mb-5 rounded-lg border border-gray-300 px-4 py-3 text-sm">
          {error}
        </p>
      )}

      <form onSubmit={handleSubmit} className="space-y-5">
        <div>
          <label htmlFor="reset-password" className="mb-2 block text-sm font-medium">
            New password
          </label>
          <div className="relative">
            <input
              id="reset-password"
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError("");
              }}
              required
              disabled={loading}
              className="w-full rounded-lg border border-gray-300 py-3 pl-4 pr-12 outline-none focus:border-black disabled:bg-gray-100"
            />
            <button
              type="button"
              onClick={() => setShowPassword((visible) => !visible)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 flex items-center px-4 text-gray-600 hover:text-black"
            >
              {showPassword ? <EyeOff aria-hidden="true" className="h-5 w-5" /> : <Eye aria-hidden="true" className="h-5 w-5" />}
            </button>
          </div>
          <PasswordRequirements password={password} />
        </div>

        <div>
          <label htmlFor="reset-confirm-password" className="mb-2 block text-sm font-medium">
            Confirm new password
          </label>
          <div className="relative">
            <input
              id="reset-confirm-password"
              type={showConfirmPassword ? "text" : "password"}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => {
                setConfirmPassword(event.target.value);
                setError("");
              }}
              required
              disabled={loading}
              className="w-full rounded-lg border border-gray-300 py-3 pl-4 pr-12 outline-none focus:border-black disabled:bg-gray-100"
            />
            <button
              type="button"
              onClick={() => setShowConfirmPassword((visible) => !visible)}
              aria-label={showConfirmPassword ? "Hide confirmed password" : "Show confirmed password"}
              aria-pressed={showConfirmPassword}
              className="absolute inset-y-0 right-0 flex items-center px-4 text-gray-600 hover:text-black"
            >
              {showConfirmPassword ? <EyeOff aria-hidden="true" className="h-5 w-5" /> : <Eye aria-hidden="true" className="h-5 w-5" />}
            </button>
          </div>
          {confirmPassword && password !== confirmPassword && (
            <p className="mt-1 text-sm text-gray-700">Passwords do not match.</p>
          )}
        </div>

        <button
          type="submit"
          disabled={loading || !formIsValid}
          className="w-full rounded-lg bg-black py-3 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading ? "Updating password..." : "Update password"}
        </button>
      </form>
    </>
  );

  if (isModal) {
    function closeOnBackdrop(event: MouseEvent<HTMLDivElement>) {
      if (event.target === event.currentTarget && !loading) onClose?.();
    }

    return (
      <div
        className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 px-4 py-6"
        role="presentation"
        onMouseDown={closeOnBackdrop}
      >
        <section
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-password-title"
          className="relative max-h-full w-full max-w-md overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 text-black shadow-xl sm:p-8"
        >
          <button
            type="button"
            onClick={onClose}
            aria-label="Close reset password dialog"
            disabled={loading}
            className="absolute right-4 top-4 rounded p-1 text-gray-600 hover:text-black disabled:opacity-50"
          >
            <X aria-hidden="true" className="h-5 w-5" />
          </button>
          <div id="reset-password-title" className="pr-8">
            {content}
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 py-8 text-black">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
        {content}
      </div>
    </div>
  );
}

export default ResetPassword;
