import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff, X } from "lucide-react";
import axios from "axios";
import api from "../api/client";
import PasswordRequirements from "../components/PasswordRequirements";
import { useToast } from "../components/ToastProvider";
import { useAuth } from "../context/AuthContext";
import { meetsPasswordPolicy } from "../utils/passwordPolicy";
import { EMAIL_SENT_NOTICE } from "../utils/emailNotifications";
import { GoogleLogin } from "@react-oauth/google";
import GoogleAuthLoadingOverlay from "../components/GoogleAuthLoadingOverlay";
import {
  AccountLinkingRequiredError,
  completeGoogleSignIn,
} from "../utils/googleAuth";

function Signup() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { refreshUser } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showOtpModal, setShowOtpModal] = useState(false);
  const [otp, setOtp] = useState("");
  const [secondsLeft, setSecondsLeft] = useState(600);
  const [resendCooldown, setResendCooldown] = useState(60);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleOverlayText, setGoogleOverlayText] = useState("Creating your account...");
  const googleRequestInFlight = useRef(false);
  const googleClientId = (
    import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
  )?.trim();
  const googleConfigured = Boolean(googleClientId);
  const authActionLoading = loading || googleLoading;

  async function handleGoogleSuccess(credential: string) {
    if (googleRequestInFlight.current) return;
    googleRequestInFlight.current = true;
    try {
      setGoogleLoading(true);
      setGoogleOverlayText("Creating your account...");
      await completeGoogleSignIn(
        credential,
        name,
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
      showToast("Account created successfully.", "success");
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
          message || "Google sign-up could not be completed. Please try again.",
          "error"
        );
      }
    } finally {
      setGoogleLoading(false);
      googleRequestInFlight.current = false;
    }
  }

  const normalizedEmail = email.trim().toLowerCase();
  const formIsValid = name.trim().length >= 2
    && name.trim().length <= 100
    && normalizedEmail.length <= 255
    && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
    && meetsPasswordPolicy(password)
    && password === confirmPassword;

  useEffect(() => {
    if (!showOtpModal) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => Math.max(0, current - 1));
      setResendCooldown((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [showOtpModal]);

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!formIsValid) return;

    try {
      setLoading(true);
      const response = await api.post("/auth/signup", {
        name: name.trim(),
        email: normalizedEmail,
        password,
        confirmPassword,
      });
      if (response.data.emailSent === true) {
        showToast(EMAIL_SENT_NOTICE, "success");
      }
      setOtp("");
      setSecondsLeft(600);
      setResendCooldown(60);
      setShowOtpModal(true);
    } catch (requestError: unknown) {
      showToast(
        (axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message
          : undefined)
          || "Unable to start signup. Please try again.",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }

  async function verifyOtp(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(otp)) {
      showToast("Enter the complete 6-digit verification code.", "error");
      return;
    }
    if (secondsLeft === 0) {
      showToast("This code has expired. Request a new one to continue.", "error");
      return;
    }

    try {
      setLoading(true);
      const response = await api.post("/auth/signup/verify", {
        email: normalizedEmail,
        otp,
      });
      if (response.data.welcomeEmailSent === true) {
        showToast(EMAIL_SENT_NOTICE, "success");
      }
      const token = response.data.token;
      if (!token) throw new Error("Authentication token was not returned.");

      localStorage.setItem("token", token);
      try {
        await api.post("/profiles", {
          name: name.trim(),
          email: normalizedEmail,
          degree: null,
          graduation_year: null,
          experience_years: 0,
          preferred_locations: null,
          preferred_roles: "",
        });
      } catch (profileError: unknown) {
        if (
          !axios.isAxiosError(profileError)
          || profileError.response?.status !== 409
        ) {
          throw profileError;
        }
      }

      const refreshed = await refreshUser();
      if (!refreshed) {
        showToast("Authentication could not be confirmed. Please try again.", "error");
        return;
      }
      navigate("/dashboard", { replace: true });
    } catch (requestError: unknown) {
      showToast(
        (axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message
          : undefined)
          || "The code could not be verified. Please try again.",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }

  async function resendOtp() {
    try {
      setLoading(true);
      const response = await api.post("/auth/signup/resend", {
        email: normalizedEmail,
      });
      if (response.data.emailSent === true) {
        showToast(EMAIL_SENT_NOTICE, "success");
      }
      setOtp("");
      setSecondsLeft(600);
      setResendCooldown(60);
    } catch (requestError: unknown) {
      showToast(
        (axios.isAxiosError<{ message?: string }>(requestError)
          ? requestError.response?.data?.message
          : undefined)
          || "Unable to resend the code. Please try again.",
        "error"
      );
    } finally {
      setLoading(false);
    }
  }

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-4 py-5 text-black sm:py-6">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-5 shadow-sm sm:p-6">
        <header className="mb-5">
          <h1 className="text-3xl font-bold">Create your account</h1>
          <p className="mt-2 text-gray-600">
            Start finding your next opportunity with Job Radar.
          </p>
        </header>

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
            Google sign-up is unavailable because VITE_GOOGLE_CLIENT_ID is not configured.
          </p>
        )}

        <div className="my-4 flex items-center gap-3">
          <div className="h-px flex-1 bg-gray-200" />
          <span className="text-xs text-gray-500">or continue with email</span>
          <div className="h-px flex-1 bg-gray-200" />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="signup-name" className="mb-1.5 block text-sm font-medium">
              Full name
            </label>
            <input
              id="signup-name"
              type="text"
              value={name}
            onChange={(event) => setName(event.target.value)}
              autoComplete="name"
              required
              disabled={authActionLoading}
              className="w-full rounded-lg border border-gray-300 px-4 py-2.5 outline-none focus:border-black disabled:bg-gray-100"
            />
            {name && (name.trim().length < 2 || name.trim().length > 100) && (
            <p className="mt-1 text-sm text-gray-700">Enter your name (2-100 characters).</p>
            )}
          </div>

          <div>
            <label htmlFor="signup-email" className="mb-1.5 block text-sm font-medium">
              Email
            </label>
            <input
              id="signup-email"
              type="email"
              value={email}
            onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
              disabled={authActionLoading}
              className="w-full rounded-lg border border-gray-300 px-4 py-2.5 outline-none focus:border-black disabled:bg-gray-100"
            />
            {email && (
            !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)
            || normalizedEmail.length > 255
            ) && (
            <p className="mt-1 text-sm text-gray-700">Enter a valid email address.</p>
            )}
          </div>

          <div>
            <label htmlFor="signup-password" className="mb-1.5 block text-sm font-medium">
              Password
            </label>
            <div className="relative">
              <input
                id="signup-password"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete="new-password"
                required
                disabled={authActionLoading}
                className="w-full rounded-lg border border-gray-300 py-2.5 pl-4 pr-12 outline-none focus:border-black disabled:bg-gray-100"
              />
              <button
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? "Hide password" : "Show password"}
                aria-pressed={showPassword}
                disabled={authActionLoading}
                className="absolute inset-y-0 right-0 flex items-center px-4 text-gray-600 hover:text-black"
              >
                {showPassword ? <EyeOff aria-hidden="true" className="h-5 w-5" /> : <Eye aria-hidden="true" className="h-5 w-5" />}
              </button>
            </div>
            <PasswordRequirements password={password} />
            {password && !meetsPasswordPolicy(password) && (
              <p className="mt-1 text-sm text-gray-700">Password must meet every requirement.</p>
            )}
          </div>

          <div>
            <label htmlFor="signup-confirm-password" className="mb-1.5 block text-sm font-medium">
              Confirm password
            </label>
            <div className="relative">
              <input
                id="signup-confirm-password"
                type={showConfirmPassword ? "text" : "password"}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                required
                disabled={authActionLoading}
                className="w-full rounded-lg border border-gray-300 py-2.5 pl-4 pr-12 outline-none focus:border-black disabled:bg-gray-100"
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((visible) => !visible)}
                aria-label={showConfirmPassword ? "Hide confirmed password" : "Show confirmed password"}
                aria-pressed={showConfirmPassword}
                disabled={authActionLoading}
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
            disabled={authActionLoading || !formIsValid}
            className="w-full rounded-lg bg-black py-2.5 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? "Sending code..." : "Create account"}
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-gray-600">
          Already have an account?{" "}
          <Link to="/login" className="font-medium text-black underline">Log in</Link>
        </p>
      </div>

      {googleLoading && (
        <GoogleAuthLoadingOverlay text={googleOverlayText} />
      )}

      {showOtpModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4 py-6"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !loading) {
              setShowOtpModal(false);
            }
          }}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="otp-title"
            className="relative w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 text-black shadow-xl sm:p-8"
          >
            <button
              type="button"
              onClick={() => setShowOtpModal(false)}
              aria-label="Close verification dialog"
              disabled={loading}
              className="absolute right-4 top-4 rounded p-1 text-gray-600 hover:text-black disabled:opacity-50"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
            <h2 id="otp-title" className="pr-8 text-2xl font-bold">Verify your email</h2>
            <p className="mt-2 text-sm text-gray-600">
              Enter the 6-digit code sent to <span className="font-medium text-black">{normalizedEmail}</span>, if available.
            </p>
            <form onSubmit={verifyOtp} className="mt-6 space-y-4">
              <label htmlFor="signup-otp" className="block text-sm font-medium">
                Verification code
              </label>
              <input
                id="signup-otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]{6}"
                maxLength={6}
                value={otp}
                onChange={(event) => {
                  setOtp(event.target.value.replace(/\D/g, "").slice(0, 6));
                }}
                aria-label="6-digit verification code"
                required
                disabled={loading}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 text-center text-2xl tracking-[0.5em] outline-none focus:border-black disabled:bg-gray-100"
              />
              <p className="text-sm text-gray-600" aria-live="polite">
                {secondsLeft > 0
                  ? `Code expires in ${minutes}:${seconds.toString().padStart(2, "0")}.`
                  : "This code has expired. Request a new one to continue."}
              </p>
              <button
                type="submit"
                disabled={loading || otp.length !== 6 || secondsLeft === 0}
                className="w-full rounded-lg bg-black py-3 font-medium text-white hover:bg-gray-800 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? "Verifying..." : "Verify email"}
              </button>
            </form>
            <button
              type="button"
              onClick={() => void resendOtp()}
              disabled={loading || resendCooldown > 0}
              className="mt-4 w-full text-sm font-medium text-black underline disabled:cursor-not-allowed disabled:text-gray-500"
            >
              {resendCooldown > 0
                ? `Resend code in ${resendCooldown}s`
                : "Resend verification code"}
            </button>
          </section>
        </div>
      )}
    </div>
  );
}

export default Signup;
