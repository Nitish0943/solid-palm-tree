import {
  addDoc,
  collection,
  getDocs,
  limit,
  query,
  where,
} from "firebase/firestore";
import type { VerificationStatus } from "@/lib/schemas/repository";
import { getFirebaseServices } from "./config";
import { stripUndefinedDeep } from "./investigations";

const REPO_AUDITS_COLLECTION = "repoAudits";

export interface StoredRepoAuditSummary {
  id: string;
  ownerUid: string;
  createdAt: string;
  repoUrl: string;
  owner: string;
  repo: string;
  defaultBranch: string;
  healthScore: number;
  grade: "A" | "B" | "C" | "D" | "F";
  findingsCount: number;
  verificationStatus: VerificationStatus | null;
  prNumber: number | null;
  prUrl: string | null;
  branchName: string | null;
}

export async function saveRepoAuditToFirestore(
  audit: Omit<StoredRepoAuditSummary, "id" | "createdAt">
): Promise<StoredRepoAuditSummary> {
  const services = getFirebaseServices();
  if (!services) {
    throw new Error("Cloud Firestore is not configured in local development mode.");
  }

  if (!services.auth.currentUser || services.auth.currentUser.uid !== audit.ownerUid) {
    throw new Error("Authenticated user mismatch. Please sign in again.");
  }

  const createdAt = new Date().toISOString();
  const payload = stripUndefinedDeep({
    ...audit,
    createdAt,
  });

  const docRef = await addDoc(
    collection(services.firestore, REPO_AUDITS_COLLECTION),
    payload
  );

  return {
    id: docRef.id,
    ...payload,
  };
}

export async function listUserRepoAudits(
  ownerUid: string
): Promise<StoredRepoAuditSummary[]> {
  const services = getFirebaseServices();
  if (!services) {
    return [];
  }

  if (!services.auth.currentUser || services.auth.currentUser.uid !== ownerUid) {
    return [];
  }

  const q = query(
    collection(services.firestore, REPO_AUDITS_COLLECTION),
    where("ownerUid", "==", ownerUid),
    limit(20)
  );

  const snapshot = await getDocs(q);
  const items: StoredRepoAuditSummary[] = snapshot.docs.map((doc) => {
    const data = doc.data() as Omit<StoredRepoAuditSummary, "id">;
    return {
      id: doc.id,
      ownerUid: data.ownerUid,
      createdAt: data.createdAt,
      repoUrl: data.repoUrl,
      owner: data.owner,
      repo: data.repo,
      defaultBranch: data.defaultBranch,
      healthScore: data.healthScore,
      grade: data.grade,
      findingsCount: data.findingsCount,
      verificationStatus: data.verificationStatus ?? null,
      prNumber: data.prNumber ?? null,
      prUrl: data.prUrl ?? null,
      branchName: data.branchName ?? null,
    };
  });

  return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
