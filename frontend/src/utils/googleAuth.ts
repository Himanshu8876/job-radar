import axios from "axios";
import api from "../api/client";

interface GoogleAuthUser {
  id: number;
  email: string;
  name?: string | null;
}

export class AccountLinkingRequiredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AccountLinkingRequiredError";
  }
}

export async function completeGoogleSignIn(
  credential: string,
  fallbackName?: string,
  onProfileOnboarding?: () => void,
  onAccountStatus?: (isNewAccount: boolean) => void
): Promise<void> {
  let response;
  try {
    response = await api.post("/auth/google", { credential });
  } catch (error: unknown) {
    if (
      axios.isAxiosError<{
        code?: string;
        message?: string;
      }>(error)
      && error.response?.status === 409
      && error.response.data?.code === "ACCOUNT_LINKING_REQUIRED"
    ) {
      throw new AccountLinkingRequiredError(
        error.response.data.message
          || "This email belongs to an existing account. Sign in with your password first."
      );
    }
    throw error;
  }

  const token = response.data.token;
  const user = response.data.user as GoogleAuthUser | undefined;
  onAccountStatus?.(response.data.isNewAccount === true);
  if (!token || !user?.id || !user.email) {
    throw new Error("Google authentication did not return a complete login.");
  }

  localStorage.setItem("token", token);

  try {
    await api.get(`/profiles/${user.id}`);
  } catch (profileError: unknown) {
    if (
      !axios.isAxiosError(profileError)
      || profileError.response?.status !== 404
    ) {
      localStorage.removeItem("token");
      throw profileError;
    }

    onProfileOnboarding?.();
    const emailLocalPart = user.email.split("@")[0] || "Job Radar User";
    const profileName =
      user.name?.trim()
      || fallbackName?.trim()
      || emailLocalPart;

    try {
      await api.post("/profiles", {
        name: profileName,
        email: user.email,
        degree: null,
        graduation_year: null,
        experience_years: 0,
        preferred_locations: null,
        preferred_roles: "",
      });
    } catch (createError: unknown) {
      if (
        !axios.isAxiosError(createError)
        || createError.response?.status !== 409
      ) {
        localStorage.removeItem("token");
        throw createError;
      }
    }
  }
}
