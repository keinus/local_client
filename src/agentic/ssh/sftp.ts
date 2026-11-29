const S_IFMT = 0o170000;
const S_IFDIR = 0o040000;

function sftpCall(sftp, method, ...args) {
  return new Promise((resolve, reject) => {
    if (!sftp || typeof sftp[method] !== 'function') return reject(new Error(`sftp_method_unavailable:${method}`));
    sftp[method](...args, (err, value) => err ? reject(err) : resolve(value));
  });
}

function isDirectory(attrs: any = {}) {
  return (Number(attrs.mode || 0) & S_IFMT) === S_IFDIR;
}

module.exports = { sftpCall, isDirectory };
