// Short links for the pitch deck: /video, /repo
export default {
  reactStrictMode: true,
  async redirects() {
    return [
      { source: "/video", destination: "https://drive.google.com/drive/folders/1Gb3wAcK4ttpWLWk4oUpNl2jOP7GOuzDv?usp=sharing", permanent: false },
      { source: "/repo", destination: "https://github.com/harshwardhan-kp/second-bell", permanent: false },
    ];
  },
};
