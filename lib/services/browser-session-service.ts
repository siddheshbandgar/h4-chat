import { getAdminFirestore } from "@/lib/clients/firebase-admin";

export type StoredBrowserSession = {
  sessionId?: string;
  taskId?: string;
  bookingPhone?: string;
  updatedAt?: string;
};

const SESSION_FIELD = "composioBrowserSessionId";
const TASK_FIELD = "composioBrowserTaskId";
const PHONE_FIELD = "bookingPhone";
const UPDATED_AT_FIELD = "composioBrowserSessionUpdatedAt";

class BrowserSessionService {
  async getSession(userId: string): Promise<StoredBrowserSession> {
    const db = getAdminFirestore();
    if (!db) {
      return {};
    }

    try {
      const snapshot = await db.doc(`users/${userId}`).get();
      const sessionId = snapshot.get(SESSION_FIELD);
      const taskId = snapshot.get(TASK_FIELD);
      const bookingPhone = snapshot.get(PHONE_FIELD);
      const updatedAt = snapshot.get(UPDATED_AT_FIELD);

      return {
        ...(typeof sessionId === "string" && sessionId ? { sessionId } : {}),
        ...(typeof taskId === "string" && taskId ? { taskId } : {}),
        ...(typeof bookingPhone === "string" && bookingPhone
          ? { bookingPhone }
          : {}),
        ...(typeof updatedAt === "string" && updatedAt ? { updatedAt } : {}),
      };
    } catch (error) {
      console.error(
        "Failed to read browser session:",
        error instanceof Error ? error.message : error,
      );
      return {};
    }
  }

  async saveSession(
    userId: string,
    patch: {
      sessionId?: string;
      taskId?: string | null;
      bookingPhone?: string;
    },
  ) {
    const db = getAdminFirestore();
    if (!db) {
      return;
    }

    try {
      const payload: Record<string, string | null> = {
        [UPDATED_AT_FIELD]: new Date().toISOString(),
      };
      if (patch.sessionId) {
        payload[SESSION_FIELD] = patch.sessionId;
      }
      if (patch.bookingPhone) {
        payload[PHONE_FIELD] = patch.bookingPhone;
      }
      if (patch.taskId) {
        payload[TASK_FIELD] = patch.taskId;
      } else if (patch.taskId === null) {
        payload[TASK_FIELD] = null;
      }

      await db.collection("users").doc(userId).set(payload, { merge: true });
    } catch (error) {
      console.error(
        "Failed to persist browser session:",
        error instanceof Error ? error.message : error,
      );
    }
  }
}

const browserSessionService = new BrowserSessionService();
export default browserSessionService;
