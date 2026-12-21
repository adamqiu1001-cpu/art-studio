// Run with: osascript -l JavaScript run-jsx-mac.js script.jsx [args ...]
// This file runs in macOS Automation (JXA). The selected JSX runs in Photoshop.
function run(argv) {
    if (!argv.length) throw new Error("Expected a JSX path followed by optional arguments");
    ObjC.import("Foundation");
    var files = $.NSFileManager.defaultManager;
    var path = $(argv[0]).stringByStandardizingPath;
    if (!path.isAbsolutePath) {
        path = files.currentDirectoryPath.stringByAppendingPathComponent(path);
    }
    if (!files.fileExistsAtPath(path)) throw new Error("JSX file not found: " + argv[0]);

    // JSON string literals also work in ExtendScript after escaping line separators.
    function literal(value) {
        return JSON.stringify(value).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
    }
    var code = "$.global.__jsxArgs=" + literal(argv.slice(1)) + ";var __r;" +
        "try{__r=$.evalFile(new File(" + literal(ObjC.unwrap(path)) + "));" +
        "if(__r instanceof Error) throw __r;}" +
        "finally{$.global.__jsxArgs=undefined;}String(__r);";
    var photoshop = Application("com.adobe.Photoshop");
    return "RESULT: " + photoshop.doJavascript(code);
}
