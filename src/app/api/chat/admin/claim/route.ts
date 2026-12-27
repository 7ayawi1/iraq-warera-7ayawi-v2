export const dynamic = "force-dynamic";

/** Claiming is disabled: the admin passcode is configured through ADMIN_PASSCODE. */
export async function POST() {
  return Response.json(
    { error: "رمز المسؤول مُعدّ مسبقاً على الخادم (ADMIN_PASSCODE)" },
    { status: 403 },
  );
}
