"""Shell registration for installed, full-trust MSIX applications."""
import xml.etree.ElementTree as ET


def extend(root, app, desktop):
    if not any(desktop.get(key) for key in ("documents", "schemes", "loginItem")):
        return
    extensions = ET.SubElement(app, "Extensions")
    for document in desktop.get("documents", []):
        suffix = document["extension"].lstrip(".").lower()
        extension = ET.SubElement(extensions, "uap:Extension", Category="windows.fileTypeAssociation")
        association = ET.SubElement(extension, "uap:FileTypeAssociation", Name="capillary." + suffix)
        ET.SubElement(association, "uap:DisplayName").text = document["name"]
        types = ET.SubElement(association, "uap:SupportedFileTypes")
        ET.SubElement(types, "uap:FileType").text = "." + suffix
    for scheme in desktop.get("schemes", []):
        extension = ET.SubElement(extensions, "uap:Extension", Category="windows.protocol")
        ET.SubElement(extension, "uap:Protocol", Name=scheme.lower())
    if desktop.get("loginItem"):
        root.set("xmlns:desktop", "http://schemas.microsoft.com/appx/manifest/desktop/windows10")
        root.set("IgnorableNamespaces", root.get("IgnorableNamespaces") + " desktop")
        extension = ET.SubElement(extensions, "desktop:Extension", Category="windows.startupTask",
                                  Executable=app.attrib["Executable"], EntryPoint=app.attrib["EntryPoint"])
        ET.SubElement(extension, "desktop:StartupTask", TaskId="CapillaryStartup", Enabled="false",
                      DisplayName=app.find("uap:VisualElements").attrib["DisplayName"])
