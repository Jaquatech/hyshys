import { useCallback, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { useAuth, useCanWrite, READ_ONLY_TIP } from "@/components/auth/auth-context";
import { ConfirmDialog } from "@/components/rules/ConfirmDialog";
import { NewUserDialog } from "@/components/users/NewUserDialog";
import { ResetPasswordDialog } from "@/components/users/ResetPasswordDialog";
import { RoleSelect } from "@/components/users/RoleSelect";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { deleteUser, listUsers, updateUser, type UserView } from "@/lib/api-users";
import { localTime, relativeTime } from "@/lib/time";
import { errorMessage } from "@/lib/utils";
import type { Role } from "@/lib/api-auth";

// The user table for admins: create, change role, disable or enable, reset a password, delete.
// The API refuses the last active admin and your own account; those answers show as a notice.
export function UsersPanel() {
  const { user } = useAuth();
  const canWrite = useCanWrite();
  const [users, setUsers] = useState<UserView[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetFor, setResetFor] = useState<UserView | null>(null);
  const [deleteFor, setDeleteFor] = useState<UserView | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setUsers(await listUsers());
      setLoadError(null);
    } catch (err) {
      setLoadError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Runs one change, then reloads the table. A refusal from the API shows as a notice above the table.
  const change = async (action: () => Promise<unknown>) => {
    setNotice(null);
    try {
      await action();
      await load();
    } catch (err) {
      setNotice(errorMessage(err));
    }
  };

  const confirmDelete = async () => {
    if (deleteFor === null) return;
    setDeleteBusy(true);
    setDeleteError(null);
    try {
      await deleteUser(deleteFor.id);
      setDeleteFor(null);
      await load();
    } catch (err) {
      setDeleteError(errorMessage(err));
    } finally {
      setDeleteBusy(false);
    }
  };

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <h1 className="text-xl font-semibold">Users</h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Accounts that sign in to this admin UI. Admins manage users and everything else; viewers can look but not
            change anything.
          </p>
        </div>
        <Button onClick={() => setCreating(true)} disabled={!canWrite} title={canWrite ? undefined : READ_ONLY_TIP}>
          <Plus className="size-4" aria-hidden />
          New user
        </Button>
      </div>

      {notice !== null && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      {loadError !== null && (
        <p role="alert" className="text-sm text-destructive">
          Could not load users: {loadError}
        </p>
      )}
      {users === null && loadError === null && <p className="text-sm text-muted-foreground">Loading users…</p>}

      {users !== null && (
        <Table aria-label="Users">
          <TableHeader>
            <TableRow>
              <TableHead>Username</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead>Created</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {users.map((row) => {
              const self = user !== null && user.id === row.id;
              return (
                <TableRow key={row.id}>
                  <TableCell className="font-medium">
                    {row.username}
                    {self && (
                      <Badge variant="outline" className="ml-2">
                        you
                      </Badge>
                    )}
                  </TableCell>
                  <TableCell>
                    <RoleSelect
                      id={`role-${row.id}`}
                      label={`Role of ${row.username}`}
                      value={row.role}
                      disabled={!canWrite}
                      onChange={(role: Role) => void change(() => updateUser(row.id, { role }))}
                    />
                  </TableCell>
                  <TableCell>
                    <Badge variant={row.disabled ? "secondary" : "outline"}>{row.disabled ? "disabled" : "active"}</Badge>
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {row.last_login_at === null ? "never" : relativeTime(row.last_login_at)}
                  </TableCell>
                  <TableCell className="text-muted-foreground" title={localTime(row.created_at)}>
                    {localTime(row.created_at)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`${row.disabled ? "Enable" : "Disable"} ${row.username}`}
                        disabled={self || !canWrite}
                        title={self ? "You can not disable your own account" : canWrite ? undefined : READ_ONLY_TIP}
                        onClick={() => void change(() => updateUser(row.id, { disabled: !row.disabled }))}
                      >
                        {row.disabled ? "Enable" : "Disable"}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Reset password of ${row.username}`}
                        disabled={!canWrite}
                        title={canWrite ? undefined : READ_ONLY_TIP}
                        onClick={() => setResetFor(row)}
                      >
                        Reset password
                      </Button>
                      <Button
                        size="sm"
                        variant="destructive"
                        aria-label={`Delete ${row.username}`}
                        disabled={self || !canWrite}
                        title={self ? "You can not delete your own account" : canWrite ? undefined : READ_ONLY_TIP}
                        onClick={() => {
                          setDeleteError(null);
                          setDeleteFor(row);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      )}

      {users !== null && users.length === 0 && (
        <Card>
          <CardContent className="pt-6 text-sm text-muted-foreground">No users yet.</CardContent>
        </Card>
      )}

      <NewUserDialog
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={() => {
          setCreating(false);
          void load();
        }}
      />

      <ResetPasswordDialog
        user={resetFor}
        onClose={() => setResetFor(null)}
        onDone={() => {
          setResetFor(null);
          void load();
        }}
      />

      <ConfirmDialog
        open={deleteFor !== null}
        title={`Delete ${deleteFor?.username ?? "user"}?`}
        description="This can not be undone. The account is removed and its sign-in sessions end at once."
        confirmLabel="Delete user"
        busy={deleteBusy}
        error={deleteError}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteFor(null)}
      />
    </div>
  );
}
