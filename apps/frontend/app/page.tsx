import { redirect } from "next/navigation";

// Mientras no exista la lista de cuadernos (HU01), el inicio abre el único cuaderno
export default function Home() {
  redirect("/cuaderno/sub_01");
}