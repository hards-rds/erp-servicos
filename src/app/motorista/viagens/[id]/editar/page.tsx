import { redirect } from "next/navigation";
import { getTransportDriverContext } from "@/lib/transport/driver-access";
import { DriverTripEditor } from "../../trip-editor";

export default async function EditDriverTripPage({ params }: { params: Promise<{ id: string }> }) {
  const access = await getTransportDriverContext();
  if (!access.ok) redirect("/motorista");
  return <DriverTripEditor access={access} id={(await params).id} />;
}
