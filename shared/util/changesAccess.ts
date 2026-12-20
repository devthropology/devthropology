// Unlike the Changes overview, model input and results require an admin role.
export function canClassifyChanges(role: string | undefined) {
  return role === "admin" || role === "superuser";
}
