const check = (ok, message) => { if (!ok) throw Error(message); };
const {generation,catalog,sample} = await capillary.invoke("source");
check(!sample && JSON.parse(catalog).tables[0].name === 'a "table', "database name");
const sql = 'SELECT * FROM "a ""table" ORDER BY "select"';
const run = async (statement, options = {}) => {
  const result = await capillary.invoke("query", {generation,sql:statement,filter:"",column:"",sort:"",desc:false,
    limit:100,offset:0,count:false,...options});
  return JSON.parse(result.page);
};
const {rows} = await run(sql);
check(rows[0][1] === null && rows[1][0].integer === "9223372036854775807" && rows[1][1].hex === "ff00", "SQLite types");
const literal = await run(sql,{filter:"%_",column:"note"});
check(literal.rows.length === 1 && literal.rows[0][2] === "<b>100%_</b>", "bound filter");
check((await run("SELECT note FROM visible WHERE note='second'")).rows.length === 1, "view");
check((await run("SELECT ';' AS quoted, 1 AS x, 2 AS x;")).columns.length === 3, "duplicate names");
for (const statement of [
  'UPDATE "a ""table" SET note = 0 RETURNING *', "PRAGMA user_version=1", "VACUUM",
  "SELECT 1; SELECT 2", "SELECT 1); ATTACH ':memory:' AS more; --",
  "SELECT load_extension('disabled')", "CREATE TEMP TABLE x AS SELECT 1"
]) {
  check(await run(statement).then(() => false, () => true), "Accepted " + statement);
}
for (const invalid of [{generation:generation-1},{limit:0},{limit:201},{sort:'" OR 1=1 --'}]) {
  check(await run(sql,invalid).then(() => false,() => true), "Invalid options accepted");
}
check(!document.querySelector("tbody b") && document.querySelector("tbody").textContent.includes("<b>100%_</b>"), "escaped cell");
return {rows:rows.length, readOnly:true};
