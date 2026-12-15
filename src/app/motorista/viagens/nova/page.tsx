import { redirect } from "next/navigation";
import { getTransportDriverContext } from "@/lib/transport/driver-access";
import { DriverTripEditor } from "../trip-editor";

export default async function NewDriverTripPage() {
  const access = await getTransportDriverContext();
  if (!access.ok) redirect("/motorista");
  return <DriverTripEditor access={access} />;
}
