((metadata) => {
  "use strict";
  function normalize(filter) {
    const filters = [];
    for (const [column, condition] of Object.entries(filter)) {
      const rules = typeof condition === "string" ? { text: condition } :
        typeof condition === "number" ? { equal: condition } : condition;
      if (!rules || Array.isArray(rules) || !Object.keys(rules).length)
        throw new TypeError("Invalid filter on " + column);
      for (const [op, value] of Object.entries(rules)) {
        if ((op === "text" || op === "contains") && typeof value === "string")
          filters.push({ column, op, text: value });
        else if (["equal", "greaterThan", "lessThan"].includes(op) && Number.isSafeInteger(value))
          filters.push({ column, op, number: value });
        else throw new TypeError("Invalid filter on " + column);
      }
    }
    return filters;
  }
  metadata.dataset = name => {
    if (typeof name !== "string" || !/^[A-Za-z][A-Za-z0-9._-]{0,57}$/.test(name) ||
        name === "cap" || name.startsWith("cap.")) throw new TypeError("Invalid dataset name");
    function view(options) {
      function request(overrides) {
        const {filter = {}, sort = "", direction = "asc", offset = 0, limit = 50, sum = ""} = {...options, ...overrides};
        if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 0 || limit > 500)
          throw new RangeError("Supply a nonnegative offset and a limit from 0 to 500");
        return { filters: normalize(filter), sort, direction, offset, limit, sum };
      }
      function page({offset, limit}, {columns, total, sum: value}) {
        const rows = Array.from({length: Math.min(limit, Math.max(0, total - offset))}, (_, i) =>
          Object.fromEntries(columns.map(c => [c.name, c.numbers[i] ?? c.texts[i]])));
        return {total, rows, sum: value};
      }
      async function query(overrides = {}) {
        const input = request(overrides);
        return page(input, await globalThis.capillary.invoke(name + ".query", input));
      }
      function queryJob(overrides = {}, options = {}) {
        const input = request(overrides);
        const task = globalThis.capillary.compute(name + ".query", input, options);
        return Object.assign(task.then(result => page(input, result)), {cancel: task.cancel});
      }
      return Object.freeze({
        query,
        ...(globalThis.capillary.compute && name.length <= 44 && {queryJob}),
        filter: filter => view({...options, filter: {...options.filter, ...filter}}),
        sort: (sort, direction = "asc") => view({...options, sort, direction}),
        async range(offset, limit) { return (await query({offset, limit})).rows; },
        async sum(sum) { return (await query({sum, limit: 0})).sum; },
        async count() { return (await query({limit: 0})).total; },
      });
    }
    return view({});
  };
})
