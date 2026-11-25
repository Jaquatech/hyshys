import type { Role } from "@/lib/api-auth";

interface RoleSelectProps {
  id: string;
  label: string;
  value: Role;
  disabled?: boolean;
  onChange: (role: Role) => void;
}

// A native select for admin or viewer, styled like the other form fields.
export function RoleSelect({ id, label, value, disabled = false, onChange }: RoleSelectProps) {
  return (
    <select
      id={id}
      aria-label={label}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(event.target.value as Role)}
      className="h-9 rounded-md border border-input bg-background px-3 py-1 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
    >
      <option value="admin">admin</option>
      <option value="viewer">viewer</option>
    </select>
  );
}
