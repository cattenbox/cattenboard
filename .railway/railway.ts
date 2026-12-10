import { defineRailway, github, project, service } from "railway/iac";
// This repository manages only its own resources in the environment. Other
// repositories export their own partial name.
// See https://docs.railway.com/infrastructure-as-code#multi-repo-projects
export const partial = "whiteboard-api";
export default defineRailway(() => {
  const whiteboardApi = service("whiteboard-api", {
    source: github("cattenbox/cattenboard", { branch: "main", checkSuites: true }),
    build: { buildEnvironment: "V3", builder: "DOCKERFILE", dockerfilePath: "Dockerfile" },
    start: "sh scripts/start.sh",
    healthcheck: "/health",
    healthcheckTimeout: 120,
    replicas: { "us-west2": 1 },
    domains: ["whiteboard-api.cattenbox.com", "whiteboard.cattenbox.com"],
  });

  return project("whiteboard-api", {
    variables: { managed: false },
    resources: [whiteboardApi],
  });
});
