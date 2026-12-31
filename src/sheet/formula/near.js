// A number to the 15 digits Excel works with, where a computer has a little
// more: 0.1+0.2 is 0.30000000000000004 and 1.005*100 is 100.49999999999999.
module.exports = { near: (x) => (Math.abs(x) < 1e15 ? Number(x.toPrecision(15)) : x) }
