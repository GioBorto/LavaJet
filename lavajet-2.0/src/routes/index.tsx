import { createFileRoute } from "@tanstack/react-router";
import Checkout from "#/components/checkout";
import { getPackages } from "#/functions/packages";

export const Route = createFileRoute("/")({
  loader: () => getPackages(),
  component: HomePage,
});

function HomePage() {
  return <Checkout packages={Route.useLoaderData()} />;
}
