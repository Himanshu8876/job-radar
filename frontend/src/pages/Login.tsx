import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, X } from "lucide-react";
import axios from "axios";
import api from "../api/client";
import { useToast } from "../components/ToastProvider";
import { useAuth } from "../context/AuthContext";
import ResetPassword from "./ResetPassword";
import { EMAIL_SENT_NOTICE } from "../utils/emailNotifications";
import { GoogleLogin } from "@react-oauth/google";
import GoogleAuthLoadingOverlay from "../components/GoogleAuthLoadingOverlay";
import {
  AccountLinkingRequiredError,
  completeGoogleSignIn,
} from "../utils/googleAuth";

function Login() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { refreshUser } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [forgotPasswordOpen, setForgotPasswordOpen] = useState(false);
  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotLoading, setForgotLoading] = useState(false);
  const [forgotStep, setForgotStep] = useState<"email" | "otp">("email");
  const [forgotOtp, setForgotOtp] = useState("");
  const [forgotSecondsLeft, setForgotSecondsLeft] = useState(600);
  const [forgotResendCooldown, setForgotResendCooldown] = useState(60);
  const [resetToken, setResetToken] = useState("");
  const [resetModalOpen, setResetModalOpen] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleOverlayText, setGoogleOverlayText] = useState("Signing you in...");
  const googleRequestInFlight = useRef(false);
  const googleClientId = (
    import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
  )?.trim();
  const googleConfigured = Boolean(googleClientId);
  const authActionLoading = loading || googleLoading || forgotLoading;

  async function handleGoogleSuccess(credential: string) {
    if (googleRequestInFlight.current) return;
    googleRequestInFlight.current = true;
    try {
      setGoogleLoading(true);
      setGoogleOverlayText("Signing you in...");
      await completeGoogleSignIn(
        credential,
        undefined,
        () => setGoogleOverlayText("Setting up your profile..."),
        (isNewAccount) => setGoogleOverlayText(
          isNewAccount ? "Creating your account..." : "Signing you in..."
        )
      );
      const refreshed = await refreshUser();
      if (!refreshed) {
        showToast("Authentication could not be confirmed. Please try again.", "error");
        return;
      }
      showToast("Logged in successfully.", "success");
      navigate("/dashboard", { replace: true });
    } catch (error: unknown) {
      if (error instanceof AccountLinkingRequiredError) {
        showToast(error.message, "error");
      } else {
        const message =
          axios.isAxiosError<{ message?: string }>(error)
            ? error.response?.data?.message
            : undefined;
        showToast(
          message || "Google sign-in could not be completed. Please try again.",
          "error"
        );
      }
    } finally {
      setGoogleLoading(false);
      googleRequestInFlight.current = false;
    }
  }

  useEffect(() => {
    if (!forgotPasswordOpen || forgotStep !== "otp") return;
    const timer = window.setInterval(() => {
      setForgotSecondsLeft((current) => Math.max(0, current - 1));
      setForgotResendCooldown((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [forgotPasswordOpen, forgotStep]);

  function validateForm() {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      showToast("Enter a valid email address.", "error");
      return false;
    }
    if (!password) {
      showToast("Enter your password.", "error");
      return false;
    }
    return true;
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();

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
      const refreshed = await refreshUser();
      if (!refreshed) {
        showToast("Authentication could not be confirmed. Please try again.", "error");
        return;
      }
      showToast("Logged in successfully.", "success");

      navigate("/dashboard", { replace: true });
    } catch (error: unknown) {
      const message =
        axios.isAxiosError<{ message?: string }>(error)
          ? error.response?.data?.message
          : undefined;
      const errorMessage = message
        || "Login failed. Please check your credentials.";

      showToast(errorMessage, "error");
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(event: FormEvent) {
    event.preventDefault();
    try {
      setForgotLoading(true);
      const response = await api.post("/auth/forgot-password", {
        email: forgotEmail,
      });
      if (response.data.challengeActive !== true) {
        showToast("Unable to send the code. Please try again.", "error");
        return;
      }
      if (response.data.emailSent === true) {
        showToast(EMAIL_SENT_NOTICE, "success");
      }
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
        showToast(
          responseData.message || "Unable to send the code. Please try again.",
          "error"
        );
        setForgotSecondsLeft(responseData.expiresInSeconds || 600);
        setForgotResendCooldown(responseData.resendAfterSeconds || 60);
      } else {
        showToast(
          responseData?.message || "Unable to process the request. Please try again.",
          "error"
        );
      }
    } finally {
      setForgotLoading(false);
    }
  }

  async function verifyForgotOtp(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(forgotOtp)) {
      showToast("Enter the complete 6-digit verification code.", "error");
      return;
    }
    if (forgotSecondsLeft === 0) {
      showToast("This code has expired. Request a new one to continue.", "error");
      return;
    }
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
      showToast(
        (axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message
          : undefined)
          || "Invalid or expired verification code.",
        "error"
      );
    } finally {
      setForgotLoading(false);
    }
  }

  async function resendForgotOtp() {
    try {
      setForgotLoading(true);
      const response = await api.post("/auth/forgot-password/resend", {
        email: forgotEmail,
      });
      if (response.data.emailSent !== true) {
        showToast("Unable to resend the code. Please try again.", "error");
        return;
      }
      showToast(EMAIL_SENT_NOTICE, "success");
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
      showToast(
        responseData?.message || "Unable to resend the code. Please try again.",
        "error"
      );
    } finally {
      setForgotLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 py-5 text-black sm:py-6">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        <div className="mb-5">
          <h1 className="text-3xl font-bold">
            Welcome back
          </h1>

          <p className="mt-2 text-gray-600">
            Login to continue to Job Radar.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="login-email" className="mb-1.5 block text-sm font-medium">
              Email
            </label>

            <input
              id="login-email"
              type="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
              disabled={authActionLoading}
              placeholder="you@example.com"
              required
              className="w-full rounded-lg border border-gray-300 px-4 py-2.5 outline-none focus:border-black"
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label htmlFor="login-password" className="text-sm font-medium">
                Password
              </label>
              <button
                type="button"
                onClick={() => {
                  setForgotEmail(email);
                  setForgotStep("email");
                  setForgotOtp("");
                  setForgotPasswordOpen(true);
                }}
                disabled={authActionLoading}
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
                }}
                disabled={authActionLoading}
                placeholder="Enter your password"
                required
                className="w-full rounded-lg border border-gray-300 py-2.5 pl-4 pr-12 outline-none focus:border-black"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                disabled={authActionLoading}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                className="absolute inset-y-0 right-0 flex items-center px-4 text-gray-600 hover:text-black"
              >
                {showPassword ? <EyeOff aria-hidden="true" className="h-5 w-5" /> : <Eye aria-hidden="true" className="h-5 w-5" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={authActionLoading}
            className="w-full rounded-lg bg-black py-2.5 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Logging in..." : "Login"}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3">
          <div className="h-px flex-1 bg-gray-200" />
          <span className="text-xs text-gray-500">or continue with email</span>
          <div className="h-px flex-1 bg-gray-200" />
        </div>

        {googleConfigured ? (
          <div className={authActionLoading ? "pointer-events-none opacity-50" : ""}>
            <GoogleLogin
              onSuccess={(response) => {
                if (response.credential) {
                  void handleGoogleSuccess(response.credential);
                } else {
                  showToast("Google sign-in credential was not returned.", "error");
                }
              }}
              onError={() => {
                showToast("Google sign-in was cancelled or failed.", "error");
              }}
              useOneTap={false}
            />
          </div>
        ) : (
          <p className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="status">
            Google sign-in is unavailable because VITE_GOOGLE_CLIENT_ID is not configured.
          </p>
        )}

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

      {googleLoading && (
        <GoogleAuthLoadingOverlay text={googleOverlayText} />
      )}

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
              disabled={authActionLoading}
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
                    disabled={authActionLoading}
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 outline-none focus:border-black disabled:bg-gray-100"
                  />
                  <button
                    type="submit"
                    disabled={authActionLoading}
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
                    }}
                    required
                    disabled={authActionLoading}
                    className="w-full rounded-lg border border-gray-300 px-4 py-3 text-center text-2xl tracking-[0.5em] outline-none focus:border-black disabled:bg-gray-100"
                  />
                  <p className="text-sm text-gray-600" aria-live="polite">
                    {forgotSecondsLeft > 0
                      ? `Code expires in ${Math.floor(forgotSecondsLeft / 60)}:${(forgotSecondsLeft % 60).toString().padStart(2, "0")}.`
                      : "This code has expired. Request a new one to continue."}
                  </p>
                  <button
                    type="submit"
                    disabled={authActionLoading || forgotOtp.length !== 6 || forgotSecondsLeft === 0}
                    className="w-full rounded-lg bg-black py-3 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {forgotLoading ? "Verifying..." : "Verify code"}
                  </button>
                </form>
                <button
                  type="button"
                  onClick={() => void resendForgotOtp()}
                  disabled={authActionLoading || forgotResendCooldown > 0}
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