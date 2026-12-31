/// <reference path="../../renderer/capillary.d.ts" />
import {scope, router} from "../../renderer/application.js";
import {cloud} from "../../renderer/cloud.js";

const services = scope<{value:number; text:string}>({value: () => 42, text:get => String(get("value"))});
services.get("text").toUpperCase();
// @ts-expect-error Undeclared service.
services.get("wrong");
const routes = router({list() {}, edit() {return () => {};}}, "list");
routes.navigate("edit");
// @ts-expect-error Undeclared route.
routes.navigate("missing");
const client = cloud("https://example.org");
client.configuration().then(doc => {const flag: boolean = doc.flags.test;});
client.adoption({consent:false});
// @ts-expect-error Consent is explicit.
client.adoption();
