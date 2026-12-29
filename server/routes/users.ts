import { Router, type RequestHandler } from "express";
import type { User } from "../../src/types";
import { createJellyfinClient } from "../clients/index.js";
import {
  createUserSchema,
  nextEntityId,
  paginateArray,
  sendApiError,
  updateUserSchema,
  validateBody,
} from "../api.js";

export interface UsersRouterDeps {
  getDB: () => any;
  saveDB: (db: any) => void;
  requireAdmin: RequestHandler;
}

export function syncJellyfinUsersFromList(jellyfinUsers: any[], db: any): void {
  if (!db.users) db.users = [];

  const liveIds = new Set(jellyfinUsers.map((ju: any) => String(ju.Id)));
  const liveNames = new Set(jellyfinUsers.map((ju: any) => String(ju.Name || "").toLowerCase()));
  const hasJellyfinAdmin = jellyfinUsers.some((ju: any) => ju.Policy?.IsAdministrator);

  // Prune stale Jellyfin users removed from the Jellyfin server, and remove the old mock admin once real Jellyfin admins exist
  db.users = db.users.filter((u: any) => {
    if (hasJellyfinAdmin && (u.id === "user_admin" || u.email === "hley59@gmail.com")) {
      return false;
    }
    if (u.email && u.email.endsWith("@jellyfin.local")) {
      return liveIds.has(String(u.id)) || liveNames.has(String(u.username || "").toLowerCase());
    }
    return true;
  });

  jellyfinUsers.forEach((ju: any) => {
    const isJellyfinAdmin = ju.Policy?.IsAdministrator || false;
    const role = isJellyfinAdmin ? "admin" : "user";

    let localUser = db.users.find(
      (u: any) => u.id === ju.Id || u.username.toLowerCase() === ju.Name.toLowerCase()
    );
    if (!localUser) {
      localUser = {
        id: ju.Id,
        username: ju.Name,
        email: `${ju.Name.toLowerCase()}@jellyfin.local`,
        role,
        permissions: {
          canRequest: true,
          canApprove: isJellyfinAdmin,
          canReject: isJellyfinAdmin,
          canManageSettings: isJellyfinAdmin,
        },
      };
      db.users.push(localUser);
    } else {
      localUser.id = ju.Id;
      localUser.username = ju.Name;
      localUser.role = role;
      if (!localUser.permissions) {
        localUser.permissions = {
          canRequest: true,
          canApprove: isJellyfinAdmin,
          canReject: isJellyfinAdmin,
          canManageSettings: isJellyfinAdmin,
        };
      }
    }
  });
}

export function createUsersRouter({
  getDB,
  saveDB,
  requireAdmin,
}: UsersRouterDeps): Router {
  const router = Router();

  // Get all users (Admin only, read-only with optional pagination & filtering)
  router.get("/api/users", requireAdmin, (req, res) => {
    const db = getDB();
    const roleFilter = typeof req.query.role === "string" ? req.query.role.trim().toLowerCase() : "";
    const qFilter = typeof req.query.q === "string" ? req.query.q.trim().toLowerCase() : "";

    let filtered: User[] = db.users || [];
    if (roleFilter && roleFilter !== "all") {
      filtered = filtered.filter((u) => u.role === roleFilter);
    }
    if (qFilter) {
      filtered = filtered.filter(
        (u) =>
          (u.username || "").toLowerCase().includes(qFilter) ||
          (u.email || "").toLowerCase().includes(qFilter)
      );
    }

    const hasExplicitPagination =
      req.query.page !== undefined ||
      req.query.pageSize !== undefined ||
      req.query.limit !== undefined;
    const paginated = paginateArray(
      filtered,
      req.query,
      hasExplicitPagination ? 50 : Math.max(filtered.length, 1),
      500
    );
    res.json({ users: paginated.items, ...paginated });
  });

  // Explicitly sync users from Jellyfin (separated from GET to avoid side effects on read)
  router.post("/api/users/sync", requireAdmin, async (_req, res) => {
    try {
      const settings = getDB().settings;
      const client = createJellyfinClient(settings);
      if (!client) {
        return res.json({ success: true, users: getDB().users || [] });
      }
      const usersRes = await client.getUsers();
      if (!usersRes.ok || !Array.isArray(usersRes.data)) {
        return sendApiError(
          res,
          502,
          "UPSTREAM_ERROR",
          usersRes.error || "Impossible de récupérer les utilisateurs Jellyfin."
        );
      }
      // Reload fresh DB after await so concurrent requests/settings/users edits are never lost
      const liveDb = getDB();
      syncJellyfinUsersFromList(usersRes.data, liveDb);
      saveDB(liveDb);
      return res.json({ success: true, users: liveDb.users || [] });
    } catch (err: any) {
      return sendApiError(
        res,
        502,
        "UPSTREAM_ERROR",
        err?.message || "Erreur lors de la synchronisation des utilisateurs Jellyfin."
      );
    }
  });

  // Create a new user
  router.post("/api/users", requireAdmin, (req, res) => {
    const body = validateBody(createUserSchema, req.body, res);
    if (!body) return;
    const { username, email, role, permissions } = body;

    const db = getDB();

    // Check duplicate email
    const exists = db.users.some((u: User) => u.email.toLowerCase() === email.toLowerCase());
    if (exists) {
      return sendApiError(res, 409, "USER_CONFLICT", "Un utilisateur avec cette adresse email existe déjà.");
    }

    const defaultPerms =
      role === "admin"
        ? { canRequest: true, canApprove: true, canReject: true, canManageSettings: true }
        : { canRequest: true, canApprove: false, canReject: false, canManageSettings: false };

    const newUser: User = {
      id: nextEntityId("user_"),
      username,
      email: email.toLowerCase(),
      role,
      permissions: permissions ? { ...defaultPerms, ...permissions } : defaultPerms,
    };

    db.users.push(newUser);

    db.logs.unshift({
      id: nextEntityId("log_user_"),
      timestamp: new Date().toISOString(),
      service: "System",
      level: "info",
      message: `Nouvel utilisateur créé : ${username} (${email}) avec le rôle ${role}.`,
    });

    saveDB(db);
    res.status(201).json({ user: newUser });
  });

  // Update user details & permissions
  router.put("/api/users/:id", requireAdmin, (req, res) => {
    const { id } = req.params;
    const body = validateBody(updateUserSchema, req.body, res);
    if (!body) return;
    const { username, email, role, permissions } = body;

    const db = getDB();
    const userIndex = db.users.findIndex((u: User) => u.id === id);

    if (userIndex === -1) {
      return sendApiError(res, 404, "NOT_FOUND", "Utilisateur introuvable.");
    }

    const user = db.users[userIndex];
    const isPrimaryAdmin = user.email?.toLowerCase() === "hley59@gmail.com";
    const adminCount = db.users.filter((u: User) => u.role === "admin").length;
    const isLastAdmin = user.role === "admin" && adminCount <= 1;

    // Prevent demoting or stripping admin privileges from the primary or last remaining admin (GHSA-g9pp-m4jq-g5jr)
    if ((isPrimaryAdmin || isLastAdmin) && role && role !== "admin") {
      return sendApiError(
        res,
        403,
        "FORBIDDEN",
        "Action interdite : impossible de retirer le rôle administrateur au compte administrateur principal ou dernier administrateur."
      );
    }
    if ((isPrimaryAdmin || isLastAdmin) && permissions && permissions.canManageSettings === false) {
      return sendApiError(
        res,
        403,
        "FORBIDDEN",
        "Action interdite : impossible de retirer les permissions d'administration au compte administrateur principal ou dernier administrateur."
      );
    }

    if (username) user.username = username;
    if (email) user.email = email.toLowerCase();
    if (role) user.role = role;
    if (permissions) user.permissions = { ...user.permissions, ...permissions };

    db.logs.unshift({
      id: nextEntityId("log_user_upd_"),
      timestamp: new Date().toISOString(),
      service: "System",
      level: "info",
      message: `Utilisateur mis à jour par l'administrateur : ${user.username} (${user.email}).`,
    });

    saveDB(db);
    res.json({ user });
  });

  // Delete user
  router.delete("/api/users/:id", requireAdmin, (req, res) => {
    const { id } = req.params;

    const db = getDB();
    const user = db.users.find((u: User) => u.id === id);

    if (!user) {
      return sendApiError(res, 404, "NOT_FOUND", "Utilisateur de la base introuvable.");
    }

    // Prevent deleting the primary admin or the last remaining admin
    const adminCount = db.users.filter((u: User) => u.role === "admin").length;
    if (
      user.email?.toLowerCase() === "hley59@gmail.com" ||
      (user.role === "admin" && adminCount <= 1)
    ) {
      return sendApiError(
        res,
        403,
        "FORBIDDEN",
        "Action interdite : vous ne pouvez pas supprimer l'administrateur principal ou le dernier administrateur."
      );
    }

    db.users = db.users.filter((u: User) => u.id !== id);

    db.logs.unshift({
      id: nextEntityId("log_user_del_"),
      timestamp: new Date().toISOString(),
      service: "System",
      level: "warn",
      message: `Utilisateur supprimé de la base de données : ${user.username} (${user.email}).`,
    });

    saveDB(db);
    res.json({ success: true, message: "Utilisateur supprimé avec succès." });
  });

  return router;
}
