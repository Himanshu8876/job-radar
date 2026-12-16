import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, X } from "lucide-react";
import axios from "axios";
import api from "../api/client";
import { useToast } from "../components/ToastProvider";
import { useAuth } from "../context/AuthContext";
import ResetPassword from "./ResetPassword";
import { EMAIL_SENT_NOTICE } from "../utils/emailNotifications";

function Login() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { refreshUser } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [fieldErrors, setFieldErrors] = useState({
    email: "",
    password: "",
  });
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotError, setForgotError] = useState("");
  const [forgotStep, setForgotStep] = useState<"email" | "otp">("email");
  const [forgotOtp, setForgotOtp] = useState("");
  const [forgotOtpError, setForgotOtpError] = useState("");
  const [forgotEmailNotice, setForgotEmailNotice] = useState("");
  const [forgotSecondsLeft, setForgotSecondsLeft] = useState(600);
  const [forgotResendCooldown, setForgotResendCooldown] = useState(60);
  const [resetToken, setResetToken] = useState("");
  const [resetModalOpen, setResetModalOpen] = useState(false);

  useEffect(() => {
    if (!forgotPasswordOpen || forgotStep !== "otp") return;
    const timer = window.setInterval(() => {
      setForgotSecondsLeft((current) => Math.max(0, current - 1));
      setForgotResendCooldown((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [forgotPasswordOpen, forgotStep]);

  function validateForm() {
    const nextErrors = {
      email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
        ? ""
        : "Enter a valid email address.",
      password: password ? "" : "Enter your password.",
    };

    setFieldErrors(nextErrors);
    return !nextErrors.email && !nextErrors.password;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");

    if (!validateForm()) {
      return;
    }

    try {
      setLoading(true);

      const response = await api.post("/auth/login", {
        email,
        password,
      });

      const token = response.data.token;

      if (!token) {
        throw new Error("Login token was not returned.");
      }

      localStorage.setItem("token", token);
      await refreshUser();
      showToast("Logged in successfully.", "success");

      navigate("/dashboard", { replace: true });
    } catch (error: unknown) {
      const message =
        axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message
          : undefined;
      const errorMessage = message
        || "Login failed. Please check your credentials.";

      setError(errorMessage);
      showToast(errorMessage, "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(event: FormEvent) {
    event.preventDefault();
    setForgotError("");
    setForgotEmailNotice("");
    setForgotOtpError("");
    try {
      setForgotLoading(true);
      const response = await api.post("/auth/forgot-password", {
        email: forgotEmail,
      });
      if (response.data.challengeActive !== true) {
        setForgotError("Unable to send the code. Please try again.");
        return;
      }
      setForgotEmailNotice(
        response.data.emailSent === true ? EMAIL_SENT_NOTICE : ""
      );
      setForgotOtp("");
      setForgotSecondsLeft(response.data.expiresInSeconds || 600);
      setForgotResendCooldown(response.data.resendAfterSeconds || 60);
      setForgotStep("otp");
    } catch (requestError: unknown) {
      const responseData = axios.isAxiosError<{
        message?: string;
        challengeActive?: boolean;
        expiresInSeconds?: number;
        resendAfterSeconds?: number;
      }>(requestError)
        ? requestError.response?.data
        : undefined;
      if (responseData?.challengeActive) {
        setForgotStep("otp");
        setForgotEmailNotice("");
        setForgotOtpError(
          responseData.message || "Unable to send the code. Please try again."
        );
        setForgotSecondsLeft(responseData.expiresInSeconds || 600);
        setForgotResendCooldown(responseData.resendAfterSeconds || 60);
      } else {
        setForgotError(
          responseData?.message || "Unable to process the request. Please try again."
        );
      }
    } finally {
      setForgotLoading(false);
    }
  }

  async function verifyForgotOtp(event: FormEvent) {
    event.preventDefault();
    setForgotOtpError("");
    if (!/^\d{6}$/.test(forgotOtp) || forgotSecondsLeft === 0) return;
    try {
      setForgotLoading(true);
      const response = await api.post("/auth/forgot-password/verify", {
        email: forgotEmail,
        otp: forgotOtp,
      });
      if (typeof response.data.token !== "string") {
        throw new Error("Reset verification token was not returned.");
      }

      setResetToken(response.data.token);
      setForgotPasswordOpen(false);
      setResetModalOpen(true);
    } catch (requestError: unknown) {
      setForgotOtpError(
        (axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message
          : undefined)
          || "Invalid or expired verification code."
      );
    } finally {
      setForgotLoading(false);
    }
  }

  async function resendForgotOtp() {
    setForgotOtpError("");
    setForgotEmailNotice("");
    try {
      setForgotLoading(true);
      const response = await api.post("/auth/forgot-password/resend", {
        email: forgotEmail,
      });
      if (response.data.emailSent !== true) {
        setForgotOtpError("Unable to resend the code. Please try again.");
        return;
      }
      setForgotEmailNotice(EMAIL_SENT_NOTICE);
      setForgotOtp("");
      setForgotSecondsLeft(response.data.expiresInSeconds || 600);
      setForgotResendCooldown(response.data.resendAfterSeconds || 60);
    } catch (requestError: unknown) {
      const responseData = axios.isAxiosError<{
        message?: string;
        resendAfterSeconds?: number;
      }>(requestError)
        ? requestError.response?.data
        : undefined;
      setForgotResendCooldown(responseData?.resendAfterSeconds || 60);
      setForgotOtpError(
        responseData?.message || "Unable to resend the code. Please try again."
      );
    } finally {
      setForgotLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 text-black">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
        <div className="mb-8">
          <h1 className="text-3xl font-bold">
            Welcome back
          </h1>

          <p className="mt-2 text-gray-600">
            Login to continue to Job Radar.
          </p>
        </div>

        {error && (
          <div className="mb-5 rounded-lg border border-gray-300 px-4 py-3 text-sm">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-5">
          <div>
            <label htmlFor="login-email" className="mb-2 block text-sm font-medium">
              Email
            </label>

            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
                setFieldErrors((current) => ({ ...current, email: "" }));
              }}
              placeholder="you@example.com"
              required
              aria-invalid={Boolean(fieldErrors.email)}
              aria-describedby={fieldErrors.email ? "login-email-error" : undefined}
              className={`w-full rounded-lg border px-4 py-3 outline-none focus:border-black ${fieldErrors.email ? "border-black" : "border-gray-300"}`}
            />
            {fieldErrors.email && (
              <p id="login-email-error" className="mt-1.5 text-sm text-gray-700">
                {fieldErrors.email}
              </p>
            )}
          </div>

          <div>
            <div className="mb-2 flex items-center justify-between">
              <label htmlFor="login-password" className="text-sm font-medium">
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  setForgotEmail(email);
                  setForgotError("");
                  setForgotOtpError("");
                  setForgotEmailNotice("");
                  setForgotStep("email");
                  setForgotOtp("");
                  setForgotPasswordOpen(true);
                }}
                className="text-sm text-black underline"
              >
                Forgot password?
              </button>
            </div>

            <div className="relative">
              <input
                id="login-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  setFieldErrors((current) => ({ ...current, password: "" }));
                }}
                placeholder="Enter your password"
                required
                aria-invalid={Boolean(fieldErrors.password)}
                aria-describedby={fieldErrors.password ? "login-password-error" : undefined}
                className={`w-full rounded-lg border py-3 pl-4 pr-12 outline-none focus:border-black ${fieldErrors.password ? "border-black" : "border-gray-300"}`}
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
            {fieldErrors.password && (
              <p id="login-password-error" className="mt-1.5 text-sm text-gray-700">
                {fieldErrors.password}
              </p>
            )}
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-black py-3 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Logging in..." : "Login"}
          </button>
        </form>

        <p className="mt-6 text-center text-sm text-gray-600">
          Don't have an account?{" "}
          <Link
            to="/signup"
            className="font-medium text-black underline"
          >
            Sign up
          </Link>
        </p>
      </div>

      {forgotPasswordOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !forgotLoading) {
              setForgotPasswordOpen(false);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="forgot-password-title"
            className="relative w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl sm:p-8"
          >
            <button
              type="button"
              onClick={() => setForgotPasswordOpen(false)}
              aria-label="Close forgot password dialog"
              disabled={forgotLoading}
              className="absolute right-4 top-4 rounded p-1 text-gray-600 hover:text-black disabled:opacity-50"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
            <h2 id="forgot-password-title" className="pr-8 text-2xl font-bold">
              Reset your password
            </h2>
            {forgotStep === "email" ? (
              <>
                <p className="mt-2 text-sm text-gray-600">
                  Enter your account email to continue. Email alone cannot reset your password.
                </p>
                <form onSubmit={handleForgotPassword} className="mt-6 space-y-4">
                  <label htmlFor="forgot-email" className="block text-sm font-medium">
                    Email
                  </label>
                  <input
                    id="forgot-email"
                    type="email"
                    autoComplete="email"
                    value={forgotEmail}
                    onChange={(event) => setForgotEmail(event.target.value)}
                    required
                    disabled={forgotLoading}
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-black disabled:bg-gray-100"
                  />
                  {forgotError && <p role="alert" className="text-sm text-gray-800">{forgotError}</p>}
                  <button
                    type="submit"
                    disabled={forgotLoading}
                    className="w-full rounded-lg bg-black py-3 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {forgotLoading ? "Continuing..." : "Continue"}
                  </button>
                </form>
              </>
            ) : (
              <>
                <p className="mt-2 text-sm text-gray-600">
                  Enter the 6-digit code for {forgotEmail}.
                </p>
                {forgotEmailNotice && (
                  <p role="status" className="mt-4 rounded-lg border border-gray-300 px-3 py-2 text-sm">
                    {forgotEmailNotice}
                  </p>
                )}
                <form onSubmit={verifyForgotOtp} className="mt-6 space-y-4">
                  <label htmlFor="forgot-otp" className="block text-sm font-medium">
                    Verification code
                  </label>
                  <input
                    id="forgot-otp"
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    value={forgotOtp}
                    onChange={(event) => {
                      setForgotOtp(event.target.value.replace(/\D/g, "").slice(0, 6));
                      setForgotOtpError("");
                    }}
                    required
                    disabled={forgotLoading}
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 text-center text-2xl tracking-[0.5em] outline-none focus:border-black disabled:bg-gray-100"
                  />
                  <p className="text-sm text-gray-600" aria-live="polite">
                    {forgotSecondsLeft > 0
                      ? `Code expires in ${Math.floor(forgotSecondsLeft / 60)}:${(forgotSecondsLeft % 60).toString().padStart(2, "0")}.`
                      : "This code has expired. Request a new one to continue."}
                  </p>
                  {forgotOtpError && <p role="alert" className="text-sm text-gray-800">{forgotOtpError}</p>}
                  <button
                    type="submit"
                    disabled={forgotLoading || forgotOtp.length !== 6 || forgotSecondsLeft === 0}
                    className="w-full rounded-lg bg-black py-3 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {forgotLoading ? "Verifying..." : "Verify code"}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => void resendForgotOtp()}
                  disabled={forgotLoading || forgotResendCooldown > 0}
                  className="mt-4 w-full text-sm font-medium text-black underline disabled:cursor-not-allowed disabled:text-gray-500"
                >
                  {forgotResendCooldown > 0
                    ? `Resend code in ${forgotResendCooldown}s`
                    : "Resend verification code"}
                </button>
              </>
            )}
          </section>
        </div>
      )}
      {resetModalOpen && (
        <ResetPassword
          token={resetToken}
          onClose={() => {
            setResetModalOpen(false);
            setResetToken("");
          }}
          onSuccess={() => {
            setResetModalOpen(false);
            setResetToken("");
            showToast("Password reset successfully.", "success");
          }}
        />
      )}
    </div>
  );
}

export default Login;