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
    <ul className="mt-2 grid grid-cols-2 gap-x-2 gap-y-1 text-xs" aria-label="Password requirements">
      {requirements.map(({ label, test }) => {
        const satisfied = test(password);
        const Icon = satisfied ? Check : Circle;
        return (
          <li
            key={label}
            className={`flex items-center gap-2 ${satisfied ? "text-green-700" : "text-gray-600"}`}
          >
            <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
            {label}
          </li>
        );
      })}
    </ul>
  );
}
