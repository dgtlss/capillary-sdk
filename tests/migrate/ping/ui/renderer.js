document.querySelector('button').onclick = async () => {
  document.querySelector('output').value = await window.api.ping();
};
window.save = () => window.api.save({ text: 'test', n: 1 });
