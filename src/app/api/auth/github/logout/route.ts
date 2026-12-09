import { NextResponse } from "next/server";
import { GITHUB_SESSION_COOKIE } from "@/lib/github/oauth";

export async function POST() {
  const response = NextResponse.json({ signedOut: true });
  response.cookies.delete(GITHUB_SESSION_COOKIE);
  return response;
}
