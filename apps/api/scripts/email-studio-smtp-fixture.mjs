import {createServer} from 'node:tls';
import {readFile} from 'node:fs/promises';
export async function ownedSmtpFixture(directory,onEnvelope=async()=>{}){
 const messages=[],sockets=new Set();let dropReply=false;
 const server=createServer({key:await readFile(directory+'/key.pem'),cert:await readFile(directory+'/cert.pem')},socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.on('error',()=>{});socket.setEncoding('utf8');
  let pending='',data=false,lines=[],bytes=0,from='',to=[],reading=false;
  socket.write('220 localhost Synthetic owned Eventor SMTP\r\n');
  async function consume(){
   if(reading)return;reading=true;
   try{let boundary;while((boundary=pending.indexOf('\r\n'))>=0){
    const line=pending.slice(0,boundary);pending=pending.slice(boundary+2);
    if(data){if(line!=='.'){lines.push(line.startsWith('..')?line.slice(1):line);bytes+=Buffer.byteLength(line);if(bytes>2097152)throw Error('Synthetic MIME limit');continue;}
     data=false;messages.push({raw:lines.join('\r\n')+'\r\n',from,to:[...to]});lines=[];bytes=0;if(dropReply){socket.destroy();return;}socket.write('250 Synthetic accepted\r\n');continue;
    }
    if(/^EHLO /i.test(line))socket.write('250-localhost\r\n250-8BITMIME\r\n250 SMTPUTF8\r\n');
    else if(/^MAIL FROM:/i.test(line)){from=line.slice(10);to=[];await onEnvelope();socket.write('250 OK\r\n');}
    else if(/^RCPT TO:/i.test(line)){to.push(line.slice(8));socket.write('250 OK\r\n');}
    else if(line==='DATA'){data=true;socket.write('354 End with dot\r\n');}
    else if(line==='QUIT'){socket.end('221 Bye\r\n');return;}
    else if(/^(RSET|NOOP)/.test(line))socket.write('250 OK\r\n');
    else socket.write('500 Unsupported fixture command\r\n');
   }}catch(error){socket.destroy(error);}finally{reading=false;}
  }
  socket.on('data',chunk=>{pending+=chunk;if(Buffer.byteLength(pending)>2097152){socket.destroy();return;}void consume();});
 });
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});
 return{port:server.address().port,messages,setDropReply:value=>{dropReply=value;},close:async()=>{for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));}};
}
