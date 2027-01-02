import { generateContentRoutes } from "./transport-characterization/generate-content.js";
import { characterize } from "./transport-characterization/harness.js";

characterize(generateContentRoutes);
