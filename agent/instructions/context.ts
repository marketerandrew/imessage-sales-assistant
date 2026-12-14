import { defineDynamic, defineInstructions } from "eve/instructions";
import { enrollment } from "../../lib/thread/enrollment";

// Facts that change per day or per enrollment, read at run time so they never enter the build.
export default defineDynamic(ctx => {
  const view = enrollment(process.env)?.view;
  const today = ctx.now.toLocaleDateString("en-US",
    { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  return defineInstructions({
    content: [
      `Today is ${today} (UTC).`,
      view
        ? `The rep's Close Smart View ID is ${view}, so there's no need to call close__fetch_smart_view first. Example close__list_objects arguments for this view: {"include_types":["lead"],"filters":[{"filter_type":"saved_search","saved_search_ids":[${JSON.stringify(view)}]}],"columns":["name","url"],"limit":15}`
        : "No Close Smart View is configured, so do not run territory-wide Close queries. Say Close is not set up.",
    ].join("\n"),
  });
});
