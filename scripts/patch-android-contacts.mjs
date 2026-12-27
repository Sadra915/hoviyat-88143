#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const androidRoot = path.resolve('android/app/src/main');
const manifestPath = path.join(androidRoot, 'AndroidManifest.xml');
const javaRoot = path.join(androidRoot, 'java');
if (!fs.existsSync(manifestPath) || !fs.existsSync(javaRoot)) {
  throw new Error('Generated Capacitor Android project was not found.');
}

function walk(dir) {
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...walk(full));
    else found.push(full);
  }
  return found;
}

const mainActivityPath = walk(javaRoot).find(file => path.basename(file) === 'MainActivity.java');
if (!mainActivityPath) throw new Error('Capacitor MainActivity.java was not found.');

const packageLine = fs.readFileSync(mainActivityPath, 'utf8').match(/^package\s+([A-Za-z0-9_.]+);/m);
if (!packageLine) throw new Error('Could not read MainActivity package name.');
const packageName = packageLine[1];
const pluginPath = path.join(path.dirname(mainActivityPath), 'HoviyatContactsPlugin.java');

const pluginJava = [
  'package ' + packageName + ';',
  '',
  'import android.Manifest;',
  'import android.database.Cursor;',
  'import android.provider.ContactsContract;',
  'import com.getcapacitor.JSArray;',
  'import com.getcapacitor.JSObject;',
  'import com.getcapacitor.PermissionState;',
  'import com.getcapacitor.Plugin;',
  'import com.getcapacitor.PluginCall;',
  'import com.getcapacitor.PluginMethod;',
  'import com.getcapacitor.annotation.CapacitorPlugin;',
  'import com.getcapacitor.annotation.Permission;',
  'import com.getcapacitor.annotation.PermissionCallback;',
  'import java.util.HashSet;',
  'import java.util.Set;',
  '',
  '@CapacitorPlugin(name = "HoviyatContacts", permissions = {',
  '    @Permission(alias = "contacts", strings = { Manifest.permission.READ_CONTACTS })',
  '})',
  'public class HoviyatContactsPlugin extends Plugin {',
  '    @PluginMethod',
  '    public void getContacts(PluginCall call) {',
  '        if (getPermissionState("contacts") != PermissionState.GRANTED) {',
  '            requestPermissionForAlias("contacts", call, "contactsPermissionCallback");',
  '            return;',
  '        }',
  '        loadContacts(call);',
  '    }',
  '',
  '    @PermissionCallback',
  '    private void contactsPermissionCallback(PluginCall call) {',
  '        if (getPermissionState("contacts") != PermissionState.GRANTED) {',
  '            call.reject("اجازه دسترسی به مخاطبین داده نشد.");',
  '            return;',
  '        }',
  '        loadContacts(call);',
  '    }',
  '',
  '    private void loadContacts(PluginCall call) {',
  '        JSArray result = new JSArray();',
  '        Set<String> seen = new HashSet<>();',
  '        String[] projection = new String[] {',
  '            ContactsContract.CommonDataKinds.Phone.CONTACT_ID,',
  '            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME,',
  '            ContactsContract.CommonDataKinds.Phone.NUMBER',
  '        };',
  '        try (Cursor cursor = getContext().getContentResolver().query(',
  '            ContactsContract.CommonDataKinds.Phone.CONTENT_URI,',
  '            projection, null, null,',
  '            ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME + " COLLATE NOCASE ASC")) {',
  '            if (cursor != null) {',
  '                int idIndex = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.CONTACT_ID);',
  '                int nameIndex = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.DISPLAY_NAME);',
  '                int phoneIndex = cursor.getColumnIndex(ContactsContract.CommonDataKinds.Phone.NUMBER);',
  '                while (cursor.moveToNext()) {',
  '                    String id = idIndex >= 0 ? cursor.getString(idIndex) : "";',
  '                    String name = nameIndex >= 0 ? cursor.getString(nameIndex) : "";',
  '                    String phone = phoneIndex >= 0 ? cursor.getString(phoneIndex) : "";',
  '                    if (phone == null || phone.trim().isEmpty()) continue;',
  '                    String key = id + "|" + phone.trim();',
  '                    if (!seen.add(key)) continue;',
  '                    JSObject item = new JSObject();',
  '                    item.put("contactId", id == null ? "" : id);',
  '                    item.put("name", name == null ? "" : name);',
  '                    item.put("phone", phone.trim());',
  '                    result.put(item);',
  '                }',
  '            }',
  '            JSObject response = new JSObject();',
  '            response.put("contacts", result);',
  '            response.put("count", result.length());',
  '            call.resolve(response);',
  '        } catch (SecurityException error) {',
  '            call.reject("اجازه دسترسی به مخاطبین در دسترس نیست.", error);',
  '        } catch (Exception error) {',
  '            call.reject("خواندن مخاطبین گوشی ناموفق بود.", error);',
  '        }',
  '    }',
  '}',
  ''
].join('\n');

fs.writeFileSync(pluginPath, pluginJava, 'utf8');

let manifest = fs.readFileSync(manifestPath, 'utf8');
if (!manifest.includes('android.permission.READ_CONTACTS')) {
  manifest = manifest.replace(/<application\b/, '    <uses-permission android:name="android.permission.READ_CONTACTS" />\n    <application');
}
if (!manifest.includes('android.permission.READ_CONTACTS')) {
  throw new Error('Could not add READ_CONTACTS permission to AndroidManifest.xml.');
}
fs.writeFileSync(manifestPath, manifest, 'utf8');

let mainActivity = fs.readFileSync(mainActivityPath, 'utf8');
if (!mainActivity.includes('registerPlugin(HoviyatContactsPlugin.class)')) {
  if (mainActivity.includes('super.onCreate(savedInstanceState);')) {
    mainActivity = mainActivity.replace(
      'super.onCreate(savedInstanceState);',
      'registerPlugin(HoviyatContactsPlugin.class);\n        super.onCreate(savedInstanceState);'
    );
    if (!mainActivity.includes('import android.os.Bundle;')) {
      mainActivity = mainActivity.replace(packageLine[0], packageLine[0] + '\n\nimport android.os.Bundle;');
    }
  } else {
    mainActivity = mainActivity.replace(
      /public class MainActivity extends BridgeActivity\s*\{/,
      'public class MainActivity extends BridgeActivity {\n    @Override\n    public void onCreate(Bundle savedInstanceState) {\n        registerPlugin(HoviyatContactsPlugin.class);\n        super.onCreate(savedInstanceState);\n    }\n'
    );
    mainActivity = mainActivity.replace(packageLine[0], packageLine[0] + '\n\nimport android.os.Bundle;');
  }
}
fs.writeFileSync(mainActivityPath, mainActivity, 'utf8');

if (!fs.readFileSync(mainActivityPath, 'utf8').includes('registerPlugin(HoviyatContactsPlugin.class)')) {
  throw new Error('Could not register the HOVIYAT Contacts native plugin.');
}
if (!fs.existsSync(pluginPath)) throw new Error('HOVIYAT Contacts native plugin source is missing.');
console.log('HOVIYAT native Contacts plugin registered with runtime permission request.');
