import {
  addDoc,
  collection,
  getDocs,
  limit,
  query,
  where,
} from "firebase/firestore";
import { getFirebaseServices } from "./config";
import type {
  InvestigationAnalysisOutcome,
  InvestigationInput,
  StoredInvestigation,
} from "@/lib/schemas/investigation";

const INVESTIGATIONS_COLLECTION = "investigations";

/**
 * Firestore rejects nested `undefined` fields; strip them recursively before addDoc.
 */
export function stripUndefinedDeep<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)) as unknown as T;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, val]) => val !== undefined)
      .map(([key, val]) => [key, stripUndefinedDeep(val)]);
    return Object.fromEntries(entries) as T;
  }
  return value;
}

export async function saveInvestigationToFirestore(params: {
  ownerUid: string;
  input: InvestigationInput;
  analysis?: InvestigationAnalysisOutcome;
}): Promise<StoredInvestigation> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error("Cloud Firestore is not configured in local development mode.");
  }

  if (!services.auth.currentUser || services.auth.currentUser.uid !== params.ownerUid) {
    throw new Error("Authenticated user mismatch. Please sign in again.");
  }

  const createdAt = new Date().toISOString();
  const payload = stripUndefinedDeep({
    ownerUid: params.ownerUid,
    createdAt,
    mode: "firebase" as const,
    input: params.input,
    ...(params.analysis ? { analysis: params.analysis } : {}),
  });

  const docRef = await addDoc(collection(services.firestore, INVESTIGATIONS_COLLECTION), payload);
  return {
    id: docRef.id,
    ...payload,
  };
}

export async function listUserInvestigations(ownerUid: string): Promise<StoredInvestigation[]> {
  const services = getFirebaseServices();
  if (!services) {
    return [];
  }

  if (!services.auth.currentUser || services.auth.currentUser.uid !== ownerUid) {
    return [];
  }

  const q = query(
    collection(services.firestore, INVESTIGATIONS_COLLECTION),
    where("ownerUid", "==", ownerUid),
    limit(25)
  );

  const snapshot = await getDocs(q);
  const items: StoredInvestigation[] = snapshot.docs.map((doc) => {
    const data = doc.data() as Omit<StoredInvestigation, "id">;
    return {
      id: doc.id,
      ownerUid: data.ownerUid,
      createdAt: data.createdAt,
      mode: data.mode ?? "firebase",
      input: data.input,
      analysis: data.analysis,
    };
  });

  // Sort newest first client-side to avoid requiring a composite Firestore index on initial setup.
  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
