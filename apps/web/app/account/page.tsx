import { requireSession } from "../../lib/session-server";
import { LogOut } from "../../lib/ui";

export const dynamic = "force-dynamic";

// The applicant's home is built in R1-M6. Until then a signed-in applicant lands here and can log out.
export default async function Account() {
  await requireSession("applicant");
  return (
    <main>
      <h1>You are signed in</h1>
      <p>Your application will appear here.</p>
      <LogOut />
    </main>
  );
}
