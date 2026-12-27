export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ configured: !!process.env.ADMIN_PASSCODE, canClaim: false });
}
