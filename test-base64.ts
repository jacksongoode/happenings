const text = "hello world";
const buffer = new TextEncoder().encode(text).buffer;

// Method 1: btoa with Uint8Array
const uint8Array = new Uint8Array(buffer);
let binaryString = "";
for (let i = 0; i < uint8Array.byteLength; i++) {
  binaryString += String.fromCharCode(uint8Array[i]);
}
const base64_1 = btoa(binaryString);
console.log("btoa:", base64_1);

// Method 2: Buffer.from
const base64_2 = Buffer.from(buffer).toString('base64');
console.log("Buffer:", base64_2);
