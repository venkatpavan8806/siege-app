import { redirect } from "next/navigation";

// /dashboard sends visitors without a session on to /login.
export default function Home() {
  redirect("/dashboard");
}
