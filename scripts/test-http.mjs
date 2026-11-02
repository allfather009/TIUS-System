async function test() {
  try {
    const res = await fetch('http://localhost:3000/finance');
    console.log('Finance HTTP Status:', res.status);
  } catch (err) {
    console.error('Fetch error:', err.message);
  }
}
test();

