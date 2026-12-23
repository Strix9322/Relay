// One bounded, ordered upload per authenticated socket. No disk writes before send.
module.exports = function uploadBuffer() {
  let batch;
  function fail() {
    batch = null;
    throw new Error('Niekompletny lub nieprawidłowy załącznik. Wybierz pliki ponownie.');
  }
  return {
    receive(m) {
      if (m.type === 'upload') {
        if (!Array.isArray(m.files) || !m.files.length || m.files.length > 50 ||
          ![m.session,m.context,m.upload].every(x=>typeof x==='string' && x.length && x.length<=4096)) fail();
        let total=0;
        const files=m.files.map(f=>{
          if (!f || typeof f.name!=='string' || !f.name.trim() || f.name.length>255 ||
            /[\\/:\x00-\x1f]/.test(f.name) || /^\.+$/.test(f.name) ||
            !Number.isSafeInteger(f.size) || f.size<0 || (total+=f.size)>50*1024*1024 ||
            typeof f.mime!=='string' || f.mime.length>160 || /[\r\n]/.test(f.mime)) fail();
          return {name:f.name,mime:f.mime,size:f.size,bytes:[]};
        });
        batch={files,session:m.session,context:m.context,id:m.upload,seq:0,index:0,offset:0};
      } else {
        if (!batch || m.upload!==batch.id || m.seq!==batch.seq || typeof m.data!=='string' ||
          !/^[A-Za-z0-9+/]+={0,2}$/.test(m.data)) fail();
        const file=batch.files[batch.index], bytes=Buffer.from(m.data,'base64');
        if(!file || !bytes.length || bytes.length>12288 || (batch.offset+=bytes.length)>file.size) fail();
        file.bytes.push(bytes);
        batch.seq++;
      }
      while(batch.files[batch.index]?.size===batch.offset){
        batch.index++;
        batch.offset=0;
      }
      if(batch.seq%8===0 || batch.index===batch.files.length) return {ack:batch.id,seq:batch.seq};
    },
    take(m) {
      if(!batch || batch.id!==m.upload || batch.session!==m.session || batch.context!==m.context ||
        batch.index!==batch.files.length) fail();
      const files=batch.files;
      batch=null;
      return files.map(f=>({name:f.name,mime:f.mime,bytes:Buffer.concat(f.bytes)}));
    }
  };
};
