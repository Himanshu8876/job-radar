import { Check, Circle } from "lucide-react";

const requirements = [
  { label: "At least 8 characters", test: (password: string) => password.length >= 8 },
  { label: "One uppercase letter", test: (password: string) => /[A-Z]/.test(password) },
  { label: "One lowercase letter", test: (password: string) => /[a-z]/.test(password) },
  { label: "One number", test: (password: string) => /[0-9]/.test(password) },
  { label: "One special character", test: (password: string) => /[^A-Za-z0-9]/.test(password) },
];

export default function PasswordRequirements({
  password,
}: {
  password: string;
}) {
  return (
    <ul className="mt-3 grid grid-cols-1 gap-1.5 text-sm sm:grid-cols-2" aria-label="Password requirements">
      {requirements.map(({ label, test }) => {
        const satisfied = test(password);
        const Icon = satisfied ? Check : Circle;
        return (
          <li
            key={label}
            className={`flex items-center gap-2 ${satisfied ? "text-green-700" : "text-gray-600"}`}
          >
            <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
            {label}
          </li>
        );
      })}
    </ul>
  );
}
