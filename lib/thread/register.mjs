// Node's native TS loader needs extensions for the app's bundler-style imports.
import { registerHooks } from "node:module";

const root = new URL("../", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL?.startsWith(root) && /^\.\.?\//.test(specifier) && !/\.\w+$/.test(specifier)) {
      return next(specifier + ".ts", context);
    }
    return next(specifier, context);
  },
});
