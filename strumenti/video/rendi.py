import subprocess, os, sys
seq=[('a0',1.3),('a1',1.2),('a2',1.2),('a3',2.2),('b0',1.6),('b1',3.8),('c0',2.0),('c1',1.6),('d0',2.21)]
XS=[0.12,0.12,0.12,0.4,0.3,0.4,0.25,0.4]
for orient in ['orizz','vert']:
    args=['ffmpeg','-y','-v','error']
    for n,d in seq:
        args+=['-loop','1','-framerate','30','-t',str(d),'-i',f'fotogrammi/{orient}/{n}.jpg']
    f=[]; prev='[0:v]'; t=0.0
    for i in range(1,len(seq)):
        X=XS[i-1]
        t+=seq[i-1][1]-X
        out=f'[x{i}]'
        f.append(f'{prev}[{i}:v]xfade=transition=fade:duration={X}:offset={t:.2f}{out}')
        prev=out
    f.append(f'{prev}format=yuv420p[v]')
    tmp=f'memoriae-video-{orient}.tmp.mp4'
    args+=['-filter_complex',';'.join(f),'-map','[v]','-r','30','-c:v','libx264','-crf','24','-preset','veryfast','-tune','stillimage','-pix_fmt','yuv420p','-movflags','+faststart','-an',tmp]
    subprocess.run(args,check=True)
    os.rename(tmp,f'memoriae-video-{orient}.mp4')
print('ok')
